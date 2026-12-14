"""REST API：认证、态势总览、预警闭环、视觉检测、场景演示与后台管理。

统一响应：成功 {"code":0,"data":...}；失败 {"code":xxxxx,"error":"..."}。
权限：Authorization: Bearer <token>，接口级权限点校验。
"""
from __future__ import annotations

import hmac
import json
import logging
import os
import re
import sqlite3
import time
from datetime import datetime, timedelta
from typing import Any

from fastapi import Depends, FastAPI, Query, Request
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from fastapi.staticfiles import StaticFiles
from starlette.exceptions import HTTPException as StarletteHTTPException
from starlette.middleware.gzip import GZipMiddleware

from ai.alert_engine import AlertEngine, TYPE_LABELS, new_event_id
from ai.llm.analyzer import SEVERITY_LABELS
from demo.scenarios import ScenarioRunner
from server.core import auth, db
from server.core.config import db_path, load_config, resolve_path
from server.core.metrics import METRICS
from server.core.ratelimit import SlidingWindowLimiter

logger = logging.getLogger("campus")

STATUS_LABELS = {"pending": "待受理", "acknowledged": "已受理",
                 "intervening": "干预中", "closed": "已闭环"}
ACTION_LABELS = {"ack": "受理预警", "voice": "语音震慑", "dispatch": "调度安保",
                 "notify": "通知领导", "onsite": "现场处置", "close": "闭环归档"}
_CODE_STATUS = {40000: 400, 40100: 401, 40300: 403, 40400: 404,
                40500: 405, 40900: 409, 42900: 429, 50000: 500}

# 登录防爆破（按 用户名+来源 IP 计数，避免单一 IP 恶意锁定他人账号）
_LOGIN_FAILS: dict[str, list] = {}
_MAX_LOGIN_TRACK = 2048
_LOCK_THRESHOLD, _LOCK_SECONDS = 5, 300

# 统一安全响应头（文档页从 CDN 加载资源，单独豁免 CSP）
_CSP = ("default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; "
        "img-src 'self' data:; media-src 'self'; connect-src 'self'; "
        "font-src 'self'; object-src 'none'; base-uri 'self'; "
        "form-action 'self'; frame-ancestors 'none'")
_USERNAME_RE = re.compile(r"^[A-Za-z0-9_.-]{3,32}$")
_DEVICE_ID_RE = re.compile(r"^[A-Za-z0-9_.-]{1,64}$")

# 用户不存在时也执行一次等价哈希，消除账号枚举的时序差异
_DUMMY_HASH = auth.hash_password("timing-equalizer")


class ApiError(Exception):
    def __init__(self, code: int, message: str) -> None:
        super().__init__(message)
        self.code = code
        self.message = message


def ok(data: Any) -> dict[str, Any]:
    return {"code": 0, "data": data}


def _token(request: Request) -> str:
    value = request.headers.get("Authorization", "")
    return value[7:].strip() if value.startswith("Bearer ") else ""


def _json_value(value: Any, default: Any) -> Any:
    """容错解析数据库中的 JSON 文本，脏数据不抛异常、不影响接口可用性。"""
    if isinstance(value, (dict, list)):
        return value
    if not value:
        return default
    try:
        parsed = json.loads(value)
        return parsed if isinstance(parsed, type(default)) else default
    except (TypeError, ValueError):
        return default


def _like(value: str) -> str:
    """LIKE 通配符转义，用户输入中的 % / _ 按字面匹配。"""
    escaped = (value.replace("\\", "\\\\")
               .replace("%", "\\%").replace("_", "\\_"))
    return f"%{escaped}%"


def _client_ip(request: Request) -> str:
    return request.client.host if request.client else "unknown"


def _prune_login_fails(now: float) -> None:
    """登录失败表容量治理：优先清理已解锁的旧键，超限时淘汰最早条目。"""
    if len(_LOGIN_FAILS) <= _MAX_LOGIN_TRACK:
        return
    for key, (fails, lock_until) in list(_LOGIN_FAILS.items()):
        if lock_until <= now and fails == 0:
            _LOGIN_FAILS.pop(key, None)
    while len(_LOGIN_FAILS) > _MAX_LOGIN_TRACK:
        _LOGIN_FAILS.pop(next(iter(_LOGIN_FAILS)))


def _serialize_alert(row: dict[str, Any]) -> dict[str, Any]:
    row["evidence"] = _json_value(row.get("evidence"), {})
    row["severity_label"] = SEVERITY_LABELS.get(row.get("severity", ""), "")
    row["type_label"] = TYPE_LABELS.get(row.get("alert_type", ""), "")
    row["status_label"] = STATUS_LABELS.get(row.get("status", ""), "")
    try:
        occurred_at = float(row.get("occurred_at") or 0)
        row["occurred_text"] = (datetime.fromtimestamp(occurred_at)
                                .strftime("%Y-%m-%d %H:%M:%S")
                                if occurred_at else "-")
    except (TypeError, ValueError, OSError):
        row["occurred_text"] = "-"
    try:
        row["confidence"] = float(row.get("confidence") or 0)
    except (TypeError, ValueError):
        row["confidence"] = 0.0
    return row


def create_app(config: dict[str, Any] | None = None,
               runtime: Any | None = None) -> FastAPI:
    cfg = config or load_config()
    database = db_path(cfg)
    db.init_db(database, seed=True)

    engine = AlertEngine(cfg)
    if runtime is None:
        try:
            from campus_ai.runtime import CampusRuntime
            runtime = CampusRuntime(
                config_path=resolve_path(cfg["campus_ai"]["config_path"]))
        except Exception as exc:  # noqa: BLE001 - 运行时不可用不影响主服务
            import logging
            logging.getLogger("campus").warning("campus_ai 运行时不可用: %s", exc)
            runtime = None
    runner = ScenarioRunner(cfg, engine, runtime)

    app = FastAPI(title=cfg["app"]["name"], version=cfg["app"]["version"],
                  docs_url="/api/docs", redoc_url=None)
    # 跨域白名单：默认仅本机演示端口，避免任意站点携带凭据读取接口
    cors_origins = [str(o) for o in (cfg["app"].get("cors_origins") or [])]
    app.add_middleware(
        CORSMiddleware, allow_origins=cors_origins,
        allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
        allow_headers=["Authorization", "Content-Type", "X-Integration-Token"],
        max_age=600)
    app.add_middleware(GZipMiddleware, minimum_size=512)  # 响应压缩：文本/JSON ≥512B
    app.state.config = cfg
    app.state.runtime = runtime
    app.state.login_fails = _LOGIN_FAILS
    max_body_bytes = int(cfg["app"].get("max_body_bytes", 2 * 1024 * 1024))

    # ---------- 安全与性能中间件：限流 / 耗时统计 / 安全响应头 ----------
    rate_cfg = cfg["app"].get("rate_limit", {})
    rate_enabled = bool(rate_cfg.get("enabled", True))
    login_fail_limit = int(rate_cfg.get("login_fail_per_min", 50))
    api_limit = int(rate_cfg.get("api_per_min", 600))
    limiter = SlidingWindowLimiter(60.0)
    app.state.limiter = limiter

    def _limited() -> JSONResponse:
        return JSONResponse(status_code=429,
                            content={"code": 42900,
                                     "error": "请求过于频繁，请稍后重试"})

    def _with_security(response: JSONResponse, path: str) -> JSONResponse:
        """统一注入安全响应头；429/413 等提前返回同样受保护。"""
        response.headers.setdefault("X-Content-Type-Options", "nosniff")
        response.headers.setdefault("X-Frame-Options", "DENY")
        response.headers.setdefault("Referrer-Policy", "no-referrer")
        response.headers.setdefault(
            "Permissions-Policy", "geolocation=(), microphone=(), camera=()")
        response.headers.setdefault("Cross-Origin-Opener-Policy", "same-origin")
        # Swagger UI 依赖 CDN 资源，文档页豁免 CSP，其余页面强制同源加载
        if not path.startswith("/api/docs"):
            response.headers.setdefault("Content-Security-Policy", _CSP)
        # 静态资源缓存策略：CSS/JS 短缓存重校验，HTML 每次重校验，音频长缓存
        if path.startswith(("/css/", "/js/")):
            response.headers.setdefault(
                "Cache-Control", "public, max-age=300, must-revalidate")
        elif path == "/" or path.endswith(".html"):
            response.headers.setdefault("Cache-Control", "no-cache")
        elif path.startswith("/audio_assets/"):
            response.headers.setdefault(
                "Cache-Control", "public, max-age=86400")
        return response

    def _latency_key(path: str) -> str:
        return "/".join(
            ":id" if seg.startswith(("ALM-", "EVT-")) or seg.isdigit()
            or len(seg) > 24 else seg
            for seg in path.split("/"))

    @app.middleware("http")
    async def security_and_metrics(request: Request, call_next):
        start = time.perf_counter()
        path = request.url.path
        ip = _client_ip(request)
        is_login = path == "/api/v1/auth/login"
        is_api = path.startswith("/api/")
        # 请求体大小限制：超大 JSON 在进入路由前直接拒绝
        if request.method in ("POST", "PUT", "PATCH"):
            length = request.headers.get("content-length")
            if length:
                try:
                    too_large = int(length) > max_body_bytes
                except ValueError:
                    too_large = False
                if too_large:
                    # 读取并丢弃有限数据，避免客户端仍在上传时连接被复位
                    drained = 0
                    drain_limit = max_body_bytes + 64 * 1024
                    async for chunk in request.stream():
                        drained += len(chunk)
                        if drained >= drain_limit:
                            break
                    return _with_security(JSONResponse(
                        status_code=413,
                        content={"code": 40000,
                                 "error": "请求体过大"}), path)
        if rate_enabled:
            if is_login and limiter.count(ip, "login_fail") >= login_fail_limit:
                return _with_security(_limited(), path)
            if is_api and not is_login and limiter.count(ip, "api") >= api_limit:
                return _with_security(_limited(), path)
        response = await call_next(request)
        if rate_enabled:
            if is_login and response.status_code >= 400:
                limiter.add(ip, "login_fail")   # 只统计失败尝试，防爆破
            elif is_api and not is_login:
                limiter.add(ip, "api")
        METRICS.observe(_latency_key(path),
                        (time.perf_counter() - start) * 1000)
        return _with_security(response, path)

    # ---------- 依赖 ----------
    def get_conn():
        conn = db.connect(database)
        try:
            yield conn
        finally:
            conn.close()

    def require(perm: str | None = None):
        def dep(request: Request, conn: sqlite3.Connection = Depends(get_conn)):
            user = auth.resolve_session(conn, _token(request))
            if not user:
                raise ApiError(40100, "未登录或登录已过期")
            if perm and not auth.has_permission(user["role"], perm):
                raise ApiError(40300, f"无权限执行该操作（需要 {perm}）")
            return user
        return dep

    @app.exception_handler(ApiError)
    def _handle(request: Request, exc: ApiError):
        return JSONResponse(status_code=_CODE_STATUS.get(exc.code, 400),
                            content={"code": exc.code, "error": exc.message})

    @app.exception_handler(RequestValidationError)
    def _handle_validation(request: Request, exc: RequestValidationError):
        """参数校验统一返回 40000，隐藏框架内部结构，仅给出定位与原因。"""
        errors = exc.errors()
        first = errors[0] if errors else {}
        loc = ".".join(str(part) for part in first.get("loc", ())
                       if part not in ("body", "query", "path"))
        reason = first.get("msg", "参数不合法")
        message = f"参数校验失败：{loc} {reason}".strip() if loc else \
            f"参数校验失败：{reason}"
        return JSONResponse(status_code=400,
                            content={"code": 40000, "error": message})

    @app.exception_handler(StarletteHTTPException)
    def _handle_http(request: Request, exc: StarletteHTTPException):
        """404/405 等框架异常同样遵循 {code,error} 契约。"""
        code = {401: 40100, 403: 40300, 404: 40400, 405: 40500,
                429: 42900}.get(exc.status_code, 40000)
        return JSONResponse(status_code=exc.status_code,
                            content={"code": code, "error": str(exc.detail)})

    @app.exception_handler(Exception)
    def _handle_unexpected(request: Request, exc: Exception):
        """兜底异常：记录堆栈供排障，响应不泄露内部实现。"""
        logger.exception("未处理异常 %s %s", request.method, request.url.path)
        return JSONResponse(status_code=500,
                            content={"code": 50000, "error": "服务器内部错误"})

    # ---------- 健康检查 ----------
    @app.get("/api/v1/health")
    def health():
        return ok({"status": "up", "time": time.time(),
                   "version": cfg["app"]["version"],
                   "runtime": bool(runtime)})

    # ---------- 认证 ----------
    @app.post("/api/v1/auth/login")
    def login(body: dict[str, Any], request: Request,
              conn: sqlite3.Connection = Depends(get_conn)):
        username = str(body.get("username", "")).strip()
        password = str(body.get("password", ""))
        if not username or not password:
            raise ApiError(40000, "用户名与密码不能为空")
        if len(username) > 64 or len(password) > 256:
            raise ApiError(40000, "用户名或密码长度超出限制")
        now = time.time()
        fail_key = f"{username}|{_client_ip(request)}"
        record = _LOGIN_FAILS.get(fail_key)
        if record and record[1] > now:
            raise ApiError(40300, "失败次数过多，账号已临时锁定，请 5 分钟后重试")
        row = conn.execute(
            "SELECT username,password_hash,name,role,enabled FROM users "
            "WHERE username=?", (username,)).fetchone()
        # 账号不存在时也执行等价哈希，避免通过响应时延枚举有效账号
        stored_hash = row["password_hash"] if row else _DUMMY_HASH
        password_ok = auth.verify_password(password, stored_hash)
        if not row or not row["enabled"] or not password_ok:
            fails, lock_until = _LOGIN_FAILS.get(fail_key, [0, 0.0])
            fails += 1
            if fails >= _LOCK_THRESHOLD:
                fails, lock_until = 0, now + _LOCK_SECONDS
            _LOGIN_FAILS[fail_key] = [fails, lock_until]
            _prune_login_fails(now)
            METRICS.incr("auth.login_fail")
            raise ApiError(40100, "用户名或密码错误")
        _LOGIN_FAILS.pop(fail_key, None)
        token = auth.create_session(conn, username, row["role"],
                                    int(cfg["app"]["token_ttl_sec"]))
        db.audit(conn, username, "login", "登录成功")
        METRICS.incr("auth.login_ok")
        return ok({"token": token,
                   "user": {"username": username, "name": row["name"],
                            "role": row["role"],
                            "role_label": auth.ROLE_LABELS.get(row["role"], ""),
                            "permissions": auth.permissions_of(row["role"])}})

    @app.post("/api/v1/auth/logout")
    def logout(request: Request, conn: sqlite3.Connection = Depends(get_conn)):
        token = _token(request)
        if token:
            auth.drop_session(conn, token)
        return ok({"message": "已退出"})

    @app.get("/api/v1/auth/me")
    def me(user: dict = Depends(require()),
           conn: sqlite3.Connection = Depends(get_conn)):
        row = conn.execute("SELECT name FROM users WHERE username=?",
                           (user["username"],)).fetchone()
        return ok({"username": user["username"], "role": user["role"],
                   "name": row["name"] if row else user["username"],
                   "role_label": auth.ROLE_LABELS.get(user["role"], ""),
                   "permissions": auth.permissions_of(user["role"])})

    # ---------- 态势总览 ----------
    @app.get("/api/v1/overview")
    def overview(user: dict = Depends(require("event.view")),
                 conn: sqlite3.Connection = Depends(get_conn)):
        now = time.time()
        today_start = datetime.now().replace(hour=0, minute=0, second=0,
                                             microsecond=0).timestamp()
        stats = {
            "alerts_total": db.scalar(conn, "SELECT COUNT(*) FROM alerts"),
            "alerts_today": db.scalar(
                conn, "SELECT COUNT(*) FROM alerts WHERE occurred_at>=?",
                (today_start,)),
            "pending": db.scalar(
                conn, "SELECT COUNT(*) FROM alerts WHERE status!='closed'"),
            "red_open": db.scalar(
                conn, "SELECT COUNT(*) FROM alerts WHERE severity='red' "
                      "AND status!='closed'"),
            "interventions": db.scalar(conn, "SELECT COUNT(*) FROM interventions"),
            "events_today": db.scalar(
                conn, "SELECT COUNT(*) FROM events WHERE created_at>=?",
                (today_start,)),
            "orders_pending": db.scalar(
                conn, "SELECT COUNT(*) FROM work_orders WHERE status='pending'"),
            "devices_online": db.scalar(
                conn, "SELECT COUNT(*) FROM devices WHERE status='online'"),
            "devices_total": db.scalar(conn, "SELECT COUNT(*) FROM devices"),
            "violations": db.scalar(conn, "SELECT COUNT(*) FROM violations"),
        }
        severity = {s: 0 for s in ("red", "orange", "yellow", "blue")}
        for row in db.query(conn,
                            "SELECT severity,COUNT(*) c FROM alerts "
                            "GROUP BY severity"):
            severity[row["severity"]] = row["c"]
        types = {k: 0 for k in TYPE_LABELS}
        for row in db.query(conn,
                            "SELECT alert_type,COUNT(*) c FROM alerts "
                            "GROUP BY alert_type"):
            types[row["alert_type"]] = row["c"]

        rows = db.query(conn, "SELECT occurred_at FROM alerts WHERE occurred_at>=?",
                        (now - 23 * 3600,))
        counts: dict[str, int] = {}
        for row in rows:
            key = datetime.fromtimestamp(row["occurred_at"]).strftime("%m-%d %H")
            counts[key] = counts.get(key, 0) + 1
        trend = []
        for i in range(23, -1, -1):
            dt = datetime.now() - timedelta(hours=i)
            trend.append({"label": dt.strftime("%H:00"),
                          "count": counts.get(dt.strftime("%m-%d %H"), 0)})

        cameras = db.query(
            conn, "SELECT device_id,location,status FROM devices "
                  "WHERE dtype='camera' ORDER BY device_id")
        # 聚合批量统计，避免逐摄像头 N+1 查询
        today_counts = {r["camera_id"]: r["c"] for r in db.query(
            conn, "SELECT camera_id,COUNT(*) c FROM alerts "
                  "WHERE occurred_at>=? GROUP BY camera_id", (today_start,))}
        last_map = {r["camera_id"]: r["t"] for r in db.query(
            conn, "SELECT camera_id,MAX(occurred_at) t FROM alerts "
                  "GROUP BY camera_id")}
        for cam in cameras:
            cam["alerts_today"] = today_counts.get(cam["device_id"], 0)
            last_t = last_map.get(cam["device_id"])
            cam["last_alert"] = (datetime.fromtimestamp(last_t).strftime(
                "%H:%M:%S") if last_t else "")

        # 最新预警仅对持有 alert.view 的角色返回，viewer 只看事件级聚合
        latest = ([_serialize_alert(r) for r in db.query(
            conn, "SELECT * FROM alerts ORDER BY occurred_at DESC LIMIT 6")]
            if auth.has_permission(user["role"], "alert.view") else [])
        return ok({"stats": stats, "severity": severity, "types": types,
                   "trend": trend, "cameras": cameras, "latest": latest,
                   "system": {"version": cfg["app"]["version"],
                              "runtime": bool(runtime),
                              "uptime_sec": METRICS.snapshot()["uptime_sec"]}})

    # ---------- 预警中心 ----------
    @app.get("/api/v1/alerts")
    def list_alerts(status: str = "", severity: str = "", alert_type: str = "",
                    camera_id: str = "", q: str = "",
                    limit: int = Query(50, ge=1, le=200),
                    offset: int = Query(0, ge=0, le=100000),
                    user: dict = Depends(require("alert.view")),
                    conn: sqlite3.Connection = Depends(get_conn)):
        where, args = ["1=1"], []
        for value, column in ((status, "status"), (severity, "severity"),
                              (alert_type, "alert_type"),
                              (camera_id, "camera_id")):
            if value:
                where.append(f"{column}=?")
                args.append(value)
        if q:
            if len(q) > 64:
                raise ApiError(40000, "搜索关键词不得超过 64 字")
            where.append("(summary LIKE ? ESCAPE '\\' "
                         "OR location LIKE ? ESCAPE '\\')")
            args += [_like(q), _like(q)]
        clause = " AND ".join(where)
        total = db.scalar(conn, f"SELECT COUNT(*) FROM alerts WHERE {clause}",
                          tuple(args))
        rows = db.query(conn, f"SELECT * FROM alerts WHERE {clause} "
                              "ORDER BY occurred_at DESC LIMIT ? OFFSET ?",
                        (*args, limit, offset))
        return ok({"records": [_serialize_alert(r) for r in rows],
                   "total": total})

    @app.get("/api/v1/alerts/{alert_id}")
    def get_alert(alert_id: str, user: dict = Depends(require("alert.view")),
                  conn: sqlite3.Connection = Depends(get_conn)):
        row = conn.execute("SELECT * FROM alerts WHERE alert_id=?",
                           (alert_id,)).fetchone()
        if not row:
            raise ApiError(40400, "预警不存在")
        data = _serialize_alert(dict(row))
        data["interventions"] = db.query(
            conn, "SELECT * FROM interventions WHERE alert_id=? ORDER BY id",
            (alert_id,))
        data["report_text"] = engine.analyzer.deep_report(data)
        return ok(data)

    @app.get("/api/v1/alerts/{alert_id}/report")
    def alert_report(alert_id: str, user: dict = Depends(require("alert.view")),
                     conn: sqlite3.Connection = Depends(get_conn)):
        row = conn.execute("SELECT * FROM alerts WHERE alert_id=?",
                           (alert_id,)).fetchone()
        if not row:
            raise ApiError(40400, "预警不存在")
        return ok({"alert_id": alert_id,
                   "report_text": engine.analyzer.deep_report(
                       _serialize_alert(dict(row)))})

    @app.post("/api/v1/alerts/{alert_id}/ack")
    def ack_alert(alert_id: str, user: dict = Depends(require("alert.handle")),
                  conn: sqlite3.Connection = Depends(get_conn)):
        changed = db.execute(
            conn, "UPDATE alerts SET status='acknowledged',ack_by=?,ack_at=? "
                  "WHERE alert_id=? AND status='pending'",
            (user["username"], time.time(), alert_id))
        if not changed:
            raise ApiError(40400, "预警不存在或已被受理")
        db.add_intervention(conn, alert_id, "ack", user["username"], "受理预警")
        db.audit(conn, user["username"], "alert.ack", alert_id)
        METRICS.incr("alert.ack")
        return ok({"alert_id": alert_id, "status": "acknowledged"})

    @app.post("/api/v1/alerts/{alert_id}/intervene")
    def intervene(alert_id: str, body: dict[str, Any],
                  user: dict = Depends(require("alert.handle")),
                  conn: sqlite3.Connection = Depends(get_conn)):
        kind = str(body.get("kind", "")).strip()
        content = str(body.get("content", "")).strip()
        if kind not in ("voice", "dispatch", "notify", "onsite"):
            raise ApiError(40000, "kind 限 voice/dispatch/notify/onsite")
        if len(content) > 500:
            raise ApiError(40000, "处置说明不得超过 500 字")
        row = conn.execute("SELECT status FROM alerts WHERE alert_id=?",
                           (alert_id,)).fetchone()
        if not row:
            raise ApiError(40400, "预警不存在")
        if row["status"] == "closed":
            raise ApiError(40000, "预警已闭环，无法继续干预")
        # 条件更新避免与并发闭环竞争把已闭环预警重新置为干预中
        changed = db.execute(
            conn, "UPDATE alerts SET status='intervening' "
                  "WHERE alert_id=? AND status!='closed'", (alert_id,))
        if not changed:
            raise ApiError(40900, "预警状态已变更，请刷新后重试")
        db.add_intervention(conn, alert_id, kind, user["username"],
                            content or _default_action(kind))
        db.audit(conn, user["username"], f"alert.intervene.{kind}", alert_id)
        METRICS.incr(f"alert.intervene.{kind}")
        return ok({"alert_id": alert_id, "status": "intervening", "kind": kind})

    @app.post("/api/v1/alerts/{alert_id}/close")
    def close_alert(alert_id: str, body: dict[str, Any],
                    user: dict = Depends(require("alert.handle")),
                    conn: sqlite3.Connection = Depends(get_conn)):
        result_text = str(body.get("result", "现场处置完成")).strip() or "现场处置完成"
        if len(result_text) > 1000:
            raise ApiError(40000, "处置结果不得超过 1000 字")
        changed = db.execute(
            conn, "UPDATE alerts SET status='closed',closed_by=?,closed_at=? "
                  "WHERE alert_id=? AND status!='closed'",
            (user["username"], time.time(), alert_id))
        if not changed:
            raise ApiError(40400, "预警不存在或已闭环")
        db.add_intervention(conn, alert_id, "close", user["username"],
                            result_text)
        db.audit(conn, user["username"], "alert.close", alert_id)
        METRICS.incr("alert.close")
        return ok({"alert_id": alert_id, "status": "closed"})

    # ---------- 视觉检测 ----------
    @app.post("/api/v1/vision/detect")
    def vision_detect(body: dict[str, Any],
                      user: dict = Depends(require("vision.detect")),
                      conn: sqlite3.Connection = Depends(get_conn)):
        frames = body.get("frames")
        if not isinstance(frames, list) or not frames:
            raise ApiError(40000, "frames 不能为空（关键点帧序列）")
        max_frames = int(cfg["vision"].get("max_input_frames", 600))
        if len(frames) > max_frames:
            raise ApiError(40000, f"frames 数量超过上限（{max_frames}）")
        camera_id = str(body.get("camera_id", "unknown")).strip()[:64] or "unknown"
        location = str(body.get("location", "未知区域")).strip()[:128] or "未知区域"
        alerts = engine.analyze_vision(
            frames, camera_id, location, bool(body.get("force")))
        persisted = [_persist_alert(conn, alert) for alert in alerts]
        db.audit(conn, user["username"], "vision.detect",
                 f"输入 {len(frames)} 帧，生成 {len(alerts)} 条预警")
        METRICS.incr("vision.detect")
        return ok({"alerts": persisted, "count": len(persisted),
                   "deduped": not alerts})

    # ---------- 场景演示 ----------
    @app.get("/api/v1/scenarios")
    def scenarios(user: dict = Depends(require())):
        return ok({"scenarios": runner.catalog()})

    @app.post("/api/v1/scenarios/{name}")
    def run_scenario(name: str, user: dict = Depends(require("scenario.run")),
                     conn: sqlite3.Connection = Depends(get_conn)):
        try:
            result = runner.run(name)
        except KeyError:
            raise ApiError(40400, f"未知场景：{name}")
        for event in result["events"]:
            db.save_event(conn, event)
            if event.get("event_type") == "work_order":
                db.save_work_order(conn, event)
        for alert in result["alerts"]:
            _persist_alert(conn, alert)
        for violation in result["violations"]:
            db.save_event(conn, violation["event"])
            db.save_violation(conn, violation["event"])
        for push in result["pushes"]:
            db.save_push(conn, push)
        db.audit(conn, user["username"], "scenario.run",
                 f"运行 {name}：预警 {len(result['alerts'])} / 事件 "
                 f"{len(result['events'])} / 工单 {len(result['orders'])}")
        METRICS.incr(f"scenario.{name}")
        return ok(result)

    # ---------- 图书馆占座扩展：事件接入 ----------
    @app.post("/api/seat_event")
    @app.post("/api/v1/seat/events")
    def seat_event(body: dict[str, Any], request: Request,
                   conn: sqlite3.Connection = Depends(get_conn)):
        token = str(cfg["app"].get("integration_token") or "")
        provided = request.headers.get("X-Integration-Token", "")
        try:
            token_ok = bool(token) and hmac.compare_digest(provided, token)
        except TypeError:
            token_ok = False
        # 集成令牌必须配置且恒定时间比较；未配置时默认拒绝，避免裸奔接入
        if not token_ok:
            raise ApiError(40300, "集成令牌无效")
        if runtime is None:
            raise ApiError(40000, "campus_ai 运行时不可用，无法接入占座事件")
        try:
            absent_minutes = float(body.get("absent_minutes", 0) or 0)
            repeat_count = int(body.get("repeat_count", 1) or 1)
        except (TypeError, ValueError):
            raise ApiError(40000, "absent_minutes / repeat_count 需为数字")
        if not 0 <= absent_minutes <= 1440:
            raise ApiError(40000, "absent_minutes 需在 0-1440 之间")
        if not 1 <= repeat_count <= 999:
            raise ApiError(40000, "repeat_count 需在 1-999 之间")
        raw_items = body.get("items") or []
        if not isinstance(raw_items, list) or len(raw_items) > 20:
            raise ApiError(40000, "items 需为不超过 20 项的数组")
        items = [str(item)[:32] for item in raw_items]
        neighbors = body.get("multi_seat_neighbors") or []
        if not isinstance(neighbors, list) or len(neighbors) > 20:
            raise ApiError(40000, "multi_seat_neighbors 需为不超过 20 项的数组")
        result = runtime.handle_seat_event({
            "camera_id": str(body.get("camera_id") or "lib-cam-01")[:64],
            "seat_id": str(body.get("seat_id") or "")[:32],
            "zone_name": str(body.get("zone_name") or "")[:64],
            "absent_minutes": absent_minutes,
            "items": items,
            "repeat_count": repeat_count,
            "snapshot": str(body.get("snapshot") or "")[:256],
            "reservation": (body.get("reservation")
                            if isinstance(body.get("reservation"), dict) else None),
            "multi_seat_neighbors": [str(n)[:32] for n in neighbors],
        })
        event = result["event"]
        db.save_event(conn, event)
        db.save_work_order(conn, event)
        db.audit(conn, "seat_monitor", "seat.event",
                 f"{body.get('seat_id')} / {body.get('absent_minutes')} 分钟")
        METRICS.incr("seat.event")
        return result

    # ---------- 事件 / 工单 / 违规 / 推送 ----------
    @app.get("/api/v1/events")
    def list_events(event_type: str = "", severity: str = "",
                    limit: int = Query(50, ge=1, le=200),
                    offset: int = Query(0, ge=0, le=100000),
                    user: dict = Depends(require("event.view")),
                    conn: sqlite3.Connection = Depends(get_conn)):
        where, args = ["1=1"], []
        if event_type:
            where.append("event_type=?")
            args.append(event_type)
        if severity:
            where.append("severity=?")
            args.append(severity)
        clause = " AND ".join(where)
        total = db.scalar(conn, f"SELECT COUNT(*) FROM events WHERE {clause}",
                          tuple(args))
        rows = db.query(conn, f"SELECT * FROM events WHERE {clause} "
                              "ORDER BY id DESC LIMIT ? OFFSET ?",
                        (*args, limit, offset))
        show_detail = auth.has_permission(user["role"], "alert.view")
        for row in rows:
            row["detail"] = (_json_value(row.get("detail"), {})
                             if show_detail else {})
            row["created_text"] = datetime.fromtimestamp(
                row["created_at"]).strftime("%Y-%m-%d %H:%M:%S")
        return ok({"records": rows, "total": total})

    @app.post("/api/v1/events/report")
    def report_event(body: dict[str, Any],
                     user: dict = Depends(require("event.report")),
                     conn: sqlite3.Connection = Depends(get_conn)):
        """现场事件上报（移动端 / 值班员 / 班主任）：快速登记人工发现的安全事件。"""
        severity = str(body.get("severity") or "yellow").strip()
        if severity not in {"red", "orange", "yellow", "blue"}:
            raise ApiError(40000, "severity 需为 red/orange/yellow/blue")
        location = str(body.get("location") or "").strip()
        summary = str(body.get("summary") or "").strip()
        if not location or not summary:
            raise ApiError(40000, "location 与 summary 不能为空")
        if len(location) > 128 or len(summary) > 200:
            raise ApiError(40000, "location / summary 超出长度限制")
        event_type = str(body.get("event_type") or "manual").strip()[:32]
        event = {
            "event_id": new_event_id(),
            "event_type": event_type,
            "severity": severity,
            "source": str(body.get("source") or "mobile_report")[:32],
            "location": location,
            "summary": summary,
            "detail": {"reporter": user["username"],
                       "channel": str(body.get("channel") or "mobile")[:16]},
            "timestamp": time.time(),
        }
        db.save_event(conn, event)
        db.audit(conn, user["username"], "event.report",
                 f"{event['event_id']} / {location}")
        METRICS.incr("event.report")
        return ok({"event_id": event["event_id"],
                   "created_at": event["timestamp"]})

    @app.get("/api/v1/events/{event_id}/trace")
    def trace_event(event_id: str, user: dict = Depends(require("event.view")),
                    conn: sqlite3.Connection = Depends(get_conn)):
        """事件溯源：按 event_id 聚合 事件→预警→干预→推送→工单→违规 全链路节点。"""
        event_rows = db.query(conn, "SELECT * FROM events WHERE event_id=?",
                              (event_id,))
        if not event_rows:
            raise ApiError(40400, "事件不存在")
        event = event_rows[0]
        event["detail"] = (_json_value(event.get("detail"), {})
                           if auth.has_permission(user["role"], "alert.view")
                           else {})
        alerts = [_serialize_alert(dict(r)) for r in db.query(
            conn, "SELECT * FROM alerts WHERE event_id=? ORDER BY id",
            (event_id,))]
        interventions = db.query(
            conn, "SELECT * FROM interventions WHERE alert_id IN "
                  "(SELECT alert_id FROM alerts WHERE event_id=?) ORDER BY id",
            (event_id,))
        pushes = db.query(conn, "SELECT * FROM push_records WHERE event_id=? "
                                "ORDER BY id", (event_id,))
        for push in pushes:
            push["targets"] = _json_value(push.get("targets"), [])
        orders = db.query(conn, "SELECT * FROM work_orders WHERE event_id=?",
                          (event_id,))
        violations = db.query(conn, "SELECT * FROM violations WHERE event_id=?",
                              (event_id,))
        # 溯源聚合按模块权限逐项裁剪，避免借事件视图横向读取其他模块数据
        if not auth.has_permission(user["role"], "alert.view"):
            alerts, interventions = [], []
        if not auth.has_permission(user["role"], "push.view"):
            pushes = []
        if not auth.has_permission(user["role"], "order.view"):
            orders = []
        if not auth.has_permission(user["role"], "violation.view"):
            violations = []

        # 统一时间线：按时间戳升序拼装，供前端溯源时间轴渲染
        timeline: list[dict[str, Any]] = [{
            "kind": "event", "at": event.get("created_at", 0),
            "label": "事件归档", "detail": event.get("summary", "")}]
        for alert in alerts:
            timeline.append({"kind": "alert", "at": alert.get("occurred_at", 0),
                             "label": f"{alert['severity_label']}预警",
                             "detail": f"{alert['alert_id']} · "
                                       f"{alert['type_label']} · "
                                       f"置信度 {round(alert['confidence'] * 100)}%"})
        for it in interventions:
            timeline.append({"kind": "intervention",
                             "at": it.get("created_at", 0),
                             "label": ACTION_LABELS.get(it.get("kind", ""),
                                                        it.get("kind", "")),
                             "detail": f"{it.get('operator', '')}"
                                       f"{' · ' + it['content'] if it.get('content') else ''}"})
        for push in pushes:
            timeline.append({"kind": "push", "at": push.get("created_at", 0),
                             "label": "定向推送",
                             "detail": "、".join(push["targets"])})
        for order in orders:
            timeline.append({"kind": "order", "at": order.get("created_at", 0),
                             "label": "占座工单",
                             "detail": f"{order.get('seat_id', '')} · "
                                       f"{order.get('status', '')}"})
        for v in violations:
            timeline.append({"kind": "violation", "at": v.get("created_at", 0),
                             "label": "违规登记",
                             "detail": f"{v.get('label', '')} · "
                                       f"置信度 {round(v.get('confidence', 0) * 100)}%"})
        timeline.sort(key=lambda x: x.get("at") or 0)
        for node in timeline:
            node["at_text"] = datetime.fromtimestamp(node["at"]).strftime(
                "%m-%d %H:%M:%S") if node.get("at") else "-"
        return ok({"event": event, "alerts": alerts,
                   "interventions": interventions, "pushes": pushes,
                   "orders": orders, "violations": violations,
                   "timeline": timeline})

    @app.get("/api/v1/orders")
    def list_orders(status: str = "",
                    user: dict = Depends(require("order.view")),
                    conn: sqlite3.Connection = Depends(get_conn)):
        sql = "SELECT * FROM work_orders"
        args: tuple = ()
        if status:
            sql += " WHERE status=?"
            args = (status,)
        rows = db.query(conn, sql + " ORDER BY id DESC LIMIT 200", args)
        for row in rows:
            row["created_text"] = datetime.fromtimestamp(
                row["created_at"]).strftime("%m-%d %H:%M")
        return ok({"records": rows})

    @app.post("/api/v1/orders/{event_id}/close")
    def close_order(event_id: str, user: dict = Depends(require("order.close")),
                    conn: sqlite3.Connection = Depends(get_conn)):
        changed = db.execute(
            conn, "UPDATE work_orders SET status='closed',closed_at=?,closed_by=? "
                  "WHERE event_id=? AND status='pending'",
            (time.time(), user["username"], event_id))
        if not changed:
            raise ApiError(40400, "工单不存在或已闭环")
        db.audit(conn, user["username"], "order.close", event_id)
        METRICS.incr("order.closed")
        return ok({"event_id": event_id, "status": "closed"})

    @app.get("/api/v1/violations")
    def list_violations(user: dict = Depends(require("violation.view")),
                        conn: sqlite3.Connection = Depends(get_conn)):
        return ok({"records": db.query(
            conn, "SELECT * FROM violations ORDER BY id DESC LIMIT 200")})

    @app.get("/api/v1/pushes")
    def list_pushes(user: dict = Depends(require("push.view")),
                    conn: sqlite3.Connection = Depends(get_conn)):
        rows = db.query(conn, "SELECT * FROM push_records ORDER BY id DESC "
                              "LIMIT 200")
        for row in rows:
            row["targets"] = _json_value(row.get("targets"), [])
            row["created_text"] = datetime.fromtimestamp(
                row["created_at"]).strftime("%m-%d %H:%M:%S")
        return ok({"records": rows})

    # ---------- 设备 / 用户 ----------
    @app.get("/api/v1/devices")
    def list_devices(user: dict = Depends(require("device.view")),
                     conn: sqlite3.Connection = Depends(get_conn)):
        return ok({"records": db.query(
            conn, "SELECT * FROM devices ORDER BY dtype,device_id")})

    @app.post("/api/v1/devices")
    def add_device(body: dict[str, Any],
                   user: dict = Depends(require("device.manage")),
                   conn: sqlite3.Connection = Depends(get_conn)):
        device_id = str(body.get("device_id", "")).strip()
        dtype = str(body.get("dtype", "")).strip()
        location = str(body.get("location", "")).strip()
        if not _DEVICE_ID_RE.match(device_id):
            raise ApiError(40000, "device_id 需为 1-64 位字母、数字、下划线、点或短横线")
        if not location or len(location) > 128:
            raise ApiError(40000, "location 必填且不得超过 128 字")
        if dtype not in ("camera", "intercom", "alarm"):
            raise ApiError(40000, "dtype 限 camera/intercom/alarm")
        try:
            db.execute(conn, "INSERT INTO devices(device_id,dtype,location,status)"
                             " VALUES(?,?,?,'online')", (device_id, dtype, location))
        except sqlite3.IntegrityError:
            raise ApiError(40900, "设备编号已存在")
        db.audit(conn, user["username"], "device.add", device_id)
        return ok({"device_id": device_id})

    @app.get("/api/v1/users")
    def list_users(user: dict = Depends(require("user.manage")),
                   conn: sqlite3.Connection = Depends(get_conn)):
        rows = db.query(conn, "SELECT id,username,name,role,enabled,created_at "
                              "FROM users ORDER BY id")
        for row in rows:
            row["role_label"] = auth.ROLE_LABELS.get(row["role"], "")
        return ok({"records": rows})

    @app.post("/api/v1/users")
    def add_user(body: dict[str, Any],
                 user: dict = Depends(require("user.manage")),
                 conn: sqlite3.Connection = Depends(get_conn)):
        username = str(body.get("username", "")).strip()
        password = str(body.get("password", ""))
        name = str(body.get("name", "")).strip() or username
        role = str(body.get("role", "")).strip()
        if not _USERNAME_RE.match(username):
            raise ApiError(40000, "用户名需为 3-32 位字母、数字、下划线、点或短横线")
        if not 8 <= len(password) <= 128:
            raise ApiError(40000, "密码长度需为 8-128 位")
        if len(name) > 64:
            raise ApiError(40000, "姓名不得超过 64 字")
        if role not in auth.ROLE_PERMISSIONS:
            raise ApiError(40000, "角色非法")
        try:
            db.execute(conn, "INSERT INTO users(username,password_hash,name,role,"
                             "created_at) VALUES(?,?,?,?,?)",
                       (username, auth.hash_password(password), name, role,
                        time.time()))
        except sqlite3.IntegrityError:
            raise ApiError(40900, "用户名已存在")
        db.audit(conn, user["username"], "user.add", username)
        return ok({"username": username})

    # ---------- 监控与审计 ----------
    @app.get("/api/v1/metrics")
    def metrics(user: dict = Depends(require("metrics.view")),
                conn: sqlite3.Connection = Depends(get_conn)):
        snap = METRICS.snapshot()
        snap["db"] = {
            "alerts": db.scalar(conn, "SELECT COUNT(*) FROM alerts"),
            "events": db.scalar(conn, "SELECT COUNT(*) FROM events"),
            "orders_pending": db.scalar(
                conn, "SELECT COUNT(*) FROM work_orders WHERE status='pending'"),
            "violations": db.scalar(conn, "SELECT COUNT(*) FROM violations"),
            "pushes": db.scalar(conn, "SELECT COUNT(*) FROM push_records"),
            "interventions": db.scalar(conn, "SELECT COUNT(*) FROM interventions"),
        }
        return ok(snap)

    @app.get("/api/v1/audit")
    def list_audit(user: dict = Depends(require("audit.view")),
                   conn: sqlite3.Connection = Depends(get_conn)):
        rows = db.query(conn, "SELECT * FROM audit_logs ORDER BY id DESC "
                              "LIMIT 100")
        for row in rows:
            row["created_text"] = datetime.fromtimestamp(
                row["created_at"]).strftime("%m-%d %H:%M:%S")
        return ok({"records": rows})

    @app.get("/api/v1/danger-words")
    def get_danger_words(user: dict = Depends(require("alert.view"))):
        if runtime is not None:
            return ok(runtime.danger_words())
        from ai.audio.danger_words import DangerWordMatcher
        return ok(DangerWordMatcher.DEFAULT)

    @app.post("/api/v1/danger-words")
    def set_danger_words(body: dict[str, list[str]],
                         user: dict = Depends(require("config.danger_words"))):
        if runtime is None:
            raise ApiError(40000, "运行时不可用，无法热更新词库")
        if not isinstance(body, dict) or not body:
            raise ApiError(40000, "词库需为非空对象")
        unknown = set(body) - {"red", "orange", "yellow"}
        if unknown:
            raise ApiError(40000, f"未知分级：{','.join(sorted(unknown))}")
        total = 0
        cleaned: dict[str, list[str]] = {}
        for level, words in body.items():
            if not isinstance(words, list):
                raise ApiError(40000, f"{level} 需为字符串数组")
            items = [str(word).strip() for word in words if str(word).strip()]
            if any(len(word) > 32 for word in items):
                raise ApiError(40000, "单条危险词不得超过 32 字")
            total += len(items)
            cleaned[level] = items
        if total > 200:
            raise ApiError(40000, "危险词总数不得超过 200 条")
        return ok(runtime.reload_danger_words(cleaned))

    # ---------- 值班管理 ----------
    SHIFT_LABELS = {"morning": "早班 08:00-16:00",
                    "evening": "中班 16:00-24:00", "night": "夜班 00:00-08:00"}
    DUTY_STATUS_LABELS = {"scheduled": "待签到", "checked_in": "值班中",
                          "completed": "已完成", "missed": "漏签"}

    def _serialize_schedule(row: dict[str, Any]) -> dict[str, Any]:
        row["shift_label"] = SHIFT_LABELS.get(row.get("shift", ""), "")
        row["status_label"] = DUTY_STATUS_LABELS.get(row.get("status", ""), "")
        row["check_in_text"] = (datetime.fromtimestamp(row["check_in_at"])
                                .strftime("%m-%d %H:%M")
                                if row.get("check_in_at") else "-")
        row["check_out_text"] = (datetime.fromtimestamp(row["check_out_at"])
                                 .strftime("%m-%d %H:%M")
                                 if row.get("check_out_at") else "-")
        return row

    def _staff_options(conn: sqlite3.Connection) -> list[dict[str, Any]]:
        """持有 duty.checkin 的账号（排班/交接候选名单）。"""
        rows = db.query(conn,
                        "SELECT username,name,role FROM users WHERE enabled=1 "
                        "ORDER BY id")
        return [r for r in rows if auth.has_permission(
            r["role"], "duty.checkin")]

    @app.get("/api/v1/duty/schedules")
    def list_schedules(user: dict = Depends(require("duty.view")),
                       conn: sqlite3.Connection = Depends(get_conn),
                       date_from: str | None = None,
                       date_to: str | None = None,
                       staff: str | None = None,
                       limit: int = Query(default=200, ge=1, le=500)):
        clauses, params = [], []
        if date_from:
            clauses.append("s.duty_date >= ?")
            params.append(date_from)
        if date_to:
            clauses.append("s.duty_date <= ?")
            params.append(date_to)
        if staff:
            clauses.append("s.staff_username = ?")
            params.append(staff)
        where = ("WHERE " + " AND ".join(clauses)) if clauses else ""
        rows = db.query(
            conn, "SELECT s.*, u.name AS staff_name FROM duty_schedules s "
                  f"LEFT JOIN users u ON u.username = s.staff_username {where} "
                  "ORDER BY s.duty_date DESC, "
                  "CASE s.shift WHEN 'morning' THEN 1 WHEN 'evening' THEN 2 "
                  "ELSE 3 END LIMIT ?", (*params, limit))
        today = datetime.now().strftime("%Y-%m-%d")
        stat_rows = db.query(
            conn, "SELECT status, COUNT(*) AS n FROM duty_schedules "
                  "WHERE duty_date = ? GROUP BY status", (today,))
        stats = {k: 0 for k in DUTY_STATUS_LABELS}
        for r in stat_rows:
            stats[r["status"]] = r["n"]
        return ok({"records": [_serialize_schedule(r) for r in rows],
                   "today_stats": stats,
                   "staff_options": _staff_options(conn),
                   "can_manage": auth.has_permission(
                       user["role"], "duty.manage"),
                   "can_checkin": auth.has_permission(
                       user["role"], "duty.checkin"),
                   "current_user": user["username"]})

    @app.post("/api/v1/duty/schedules")
    def add_schedule(body: dict[str, Any],
                     user: dict = Depends(require("duty.manage")),
                     conn: sqlite3.Connection = Depends(get_conn)):
        staff = str(body.get("staff_username", "")).strip()
        duty_date = str(body.get("duty_date", "")).strip()
        shift = str(body.get("shift", "")).strip()
        location = str(body.get("location", "")).strip()
        note = str(body.get("note", "")).strip()
        try:
            parsed_date = datetime.strptime(duty_date, "%Y-%m-%d")
        except ValueError:
            raise ApiError(40000, "duty_date 需为 yyyy-mm-dd 格式")
        if parsed_date.strftime("%Y-%m-%d") != duty_date:
            raise ApiError(40000, "duty_date 需为 yyyy-mm-dd 格式")
        if shift not in ("morning", "evening", "night"):
            raise ApiError(40000, "shift 限 morning/evening/night")
        if not location or len(location) > 64:
            raise ApiError(40000, "location 必填且不得超过 64 字")
        if len(note) > 200:
            raise ApiError(40000, "备注不得超过 200 字")
        staff_row = db.query(
            conn, "SELECT username,role FROM users WHERE username=? "
                  "AND enabled=1", (staff,))
        if not staff_row:
            raise ApiError(40000, "值班账号不存在或已停用")
        if not auth.has_permission(staff_row[0]["role"], "duty.checkin"):
            raise ApiError(40000, "该账号角色无值班签到权限，不能排班")
        try:
            db.execute(
                conn, "INSERT INTO duty_schedules(staff_username,duty_date,"
                      "shift,location,note,created_at) VALUES(?,?,?,?,?,?)",
                (staff, duty_date, shift, location, note, time.time()))
        except sqlite3.IntegrityError:
            raise ApiError(40900, "该人员当日该班次已存在，重复排班")
        db.audit(conn, user["username"], "duty.schedule.add",
                 f"{staff} {duty_date} {shift}")
        METRICS.incr("duty.scheduled")
        return ok({"staff_username": staff, "duty_date": duty_date,
                   "shift": shift})

    def _get_schedule(conn: sqlite3.Connection, schedule_id: int) -> dict:
        rows = db.query(conn, "SELECT * FROM duty_schedules WHERE id=?",
                        (schedule_id,))
        if not rows:
            raise ApiError(40400, "班次不存在")
        return rows[0]

    def _check_ownership(user: dict, schedule: dict) -> None:
        """非排班管理员只能操作本人班次。"""
        if (not auth.has_permission(user["role"], "duty.manage")
                and schedule["staff_username"] != user["username"]):
            raise ApiError(40300, "只能操作本人值班班次")

    @app.post("/api/v1/duty/schedules/{schedule_id}/check_in")
    def check_in(schedule_id: int,
                 user: dict = Depends(require("duty.checkin")),
                 conn: sqlite3.Connection = Depends(get_conn)):
        schedule = _get_schedule(conn, schedule_id)
        _check_ownership(user, schedule)
        # 条件更新原子完成状态机校验，避免并发重复签到
        changed = db.execute(
            conn, "UPDATE duty_schedules SET status='checked_in',"
                  " check_in_at=? WHERE id=? AND status='scheduled'",
            (time.time(), schedule_id))
        if not changed:
            raise ApiError(40900, "班次已签到或已结束，无法重复签到")
        db.audit(conn, user["username"], "duty.check_in", str(schedule_id))
        METRICS.incr("duty.checked_in")
        return ok({"schedule_id": schedule_id, "status": "checked_in"})

    @app.post("/api/v1/duty/schedules/{schedule_id}/check_out")
    def check_out(schedule_id: int,
                  user: dict = Depends(require("duty.checkin")),
                  conn: sqlite3.Connection = Depends(get_conn)):
        schedule = _get_schedule(conn, schedule_id)
        _check_ownership(user, schedule)
        changed = db.execute(
            conn, "UPDATE duty_schedules SET status='completed',"
                  " check_out_at=? WHERE id=? AND status='checked_in'",
            (time.time(), schedule_id))
        if not changed:
            raise ApiError(40900, "仅值班中的班次可签退")
        db.audit(conn, user["username"], "duty.check_out", str(schedule_id))
        METRICS.incr("duty.checked_out")
        return ok({"schedule_id": schedule_id, "status": "completed"})

    @app.get("/api/v1/duty/handovers")
    def list_handovers(user: dict = Depends(require("duty.view")),
                       conn: sqlite3.Connection = Depends(get_conn),
                       schedule_id: int | None = None,
                       limit: int = Query(default=100, ge=1, le=500)):
        if schedule_id:
            rows = db.query(
                conn, "SELECT * FROM duty_handovers WHERE schedule_id=? "
                      "ORDER BY id DESC LIMIT ?", (schedule_id, limit))
        else:
            rows = db.query(
                conn, "SELECT * FROM duty_handovers ORDER BY id DESC "
                      "LIMIT ?", (limit,))
        for row in rows:
            row["created_text"] = datetime.fromtimestamp(
                row["created_at"]).strftime("%m-%d %H:%M:%S")
        return ok({"records": rows})

    @app.post("/api/v1/duty/handovers")
    def add_handover(body: dict[str, Any],
                     user: dict = Depends(require("duty.checkin")),
                     conn: sqlite3.Connection = Depends(get_conn)):
        try:
            schedule_id = int(body.get("schedule_id", 0))
        except (TypeError, ValueError):
            raise ApiError(40000, "schedule_id 需为整数")
        to_user = str(body.get("to_user", "")).strip()
        content = str(body.get("content", "")).strip()
        if not content:
            raise ApiError(40000, "交接事项说明必填")
        if len(content) > 1000:
            raise ApiError(40000, "交接事项不得超过 1000 字")
        if not to_user or len(to_user) > 32:
            raise ApiError(40000, "接班人账号非法")
        _get_schedule(conn, schedule_id)
        target = db.query(conn, "SELECT username,role FROM users "
                                "WHERE username=? AND enabled=1", (to_user,))
        if not target:
            raise ApiError(40000, "接班人账号不存在或已停用")
        if not auth.has_permission(target[0]["role"], "duty.checkin"):
            raise ApiError(40000, "接班人角色无值班权限")
        db.execute(conn, "INSERT INTO duty_handovers(schedule_id,from_user,"
                         "to_user,content,created_at) VALUES(?,?,?,?,?)",
                   (schedule_id, user["username"], to_user, content,
                    time.time()))
        db.audit(conn, user["username"], "duty.handover",
                 f"班次{schedule_id} → {to_user}")
        METRICS.incr("duty.handover")
        return ok({"schedule_id": schedule_id, "to_user": to_user})

    # ---------- 静态资源 ----------
    audio_dir = resolve_path(cfg["app"].get("audio_dir", "audio_assets"))
    if os.path.isdir(audio_dir):
        app.mount("/audio_assets", StaticFiles(directory=audio_dir),
                  name="audio")
    web_dir = resolve_path(cfg["app"].get("web_dir", "web"))
    if os.path.isdir(web_dir):
        app.mount("/", StaticFiles(directory=web_dir, html=True), name="web")

    return app


def _default_action(kind: str) -> str:
    return {"voice": "播放语音震慑话术", "dispatch": "调度安保人员到场",
            "notify": "通知班主任与值班领导", "onsite": "值班人员现场处置"}.get(
        kind, "人工干预")


def _persist_alert(conn: sqlite3.Connection, alert: dict[str, Any]) -> dict[str, Any]:
    alert.setdefault("event_id", new_event_id())
    created = db.save_alert(conn, alert)
    if not created:
        return _serialize_alert(dict(alert))
    db.save_event(conn, {
        "event_id": alert["event_id"], "event_type": "alert",
        "severity": alert["severity"], "source": alert.get("camera_id", ""),
        "location": alert.get("location", ""), "summary": alert.get("summary", ""),
        "detail": alert.get("evidence", {}), "timestamp": alert["occurred_at"],
    })
    auto = alert.get("auto_action") or {}
    if auto:
        db.add_intervention(conn, alert["alert_id"], auto.get("kind", "voice"),
                            "system", auto.get("content", ""))
    return _serialize_alert(dict(alert))
