"""安全加固与健壮性回归测试。

覆盖本轮修复：
  - 会话即时失效：账号停用 / 角色变更后旧 token 立即按数据库状态鉴权
  - 分页参数边界、LIKE 通配符转义
  - 事件溯源按模块权限裁剪，防止横向越权读取
  - CORS 白名单、CSP / Permissions-Policy 安全头
  - 请求体大小限制、未配置集成令牌时拒绝接入
  - 超长/非法输入校验、脏 JSON 证据容错
  - 限流器、指标、登录失败表的内存容量上限
"""
from __future__ import annotations

import json
import threading
import time
import urllib.error
import urllib.request

import pytest
import uvicorn

from ai.alert_engine import AlertEngine
from server import api as api_module
from server.api import create_app
from server.core import db as db_layer
from server.core.config import load_config
from server.core.metrics import Metrics
from server.core.ratelimit import SlidingWindowLimiter

PORT = 8155
BASE = f"http://127.0.0.1:{PORT}"
_ALLOWED_ORIGIN = f"http://127.0.0.1:{PORT}"
_EVENT_ID = "EVT-HARDEN-0001"
_ALERT_ID = "ALM-HARDEN-1"


def _request(method, path, token=None, body=None, headers=None, raw_data=None,
             raw=False):
    data = raw_data if raw_data is not None else (
        json.dumps(body).encode() if body is not None else None)
    req = urllib.request.Request(BASE + path, data=data, method=method)
    req.add_header("Content-Type", "application/json")
    if token:
        req.add_header("Authorization", "Bearer " + token)
    for key, value in (headers or {}).items():
        req.add_header(key, value)
    try:
        with urllib.request.urlopen(req, timeout=30) as resp:
            payload = resp.read()
            if raw:
                return resp.status, dict(resp.headers), payload
            return resp.status, json.loads(payload.decode())
    except urllib.error.HTTPError as exc:
        payload = exc.read()
        if raw:
            return exc.code, dict(exc.headers), payload
        return exc.code, json.loads(payload.decode())


def _login(username, password):
    status, body = _request("POST", "/api/v1/auth/login",
                            body={"username": username, "password": password})
    assert status == 200, body
    return body["data"]["token"]


def _hget(headers: dict, name: str) -> str:
    for key, value in headers.items():
        if key.lower() == name.lower():
            return value
    return ""


@pytest.fixture(scope="module")
def server(tmp_path_factory):
    cfg = load_config()
    db_file = str(tmp_path_factory.mktemp("db") / "hardening.db")
    cfg["app"]["db_path"] = db_file
    cfg["app"]["port"] = PORT
    cfg["app"]["cors_origins"] = [_ALLOWED_ORIGIN]
    app = create_app(cfg)
    conn = db_layer.connect(db_file)
    db_layer.save_event(conn, {
        "event_id": _EVENT_ID, "event_type": "alert", "severity": "red",
        "source": "vision", "location": "加固测试楼道",
        "summary": "加固测试事件", "detail": {"reporter": "teacher"},
        "timestamp": time.time(),
    })
    db_layer.save_alert(conn, {
        "alert_id": _ALERT_ID, "event_id": _EVENT_ID, "alert_type": "attack",
        "severity": "red", "confidence": 0.9, "camera_id": "test-cam",
        "location": "加固测试楼道", "summary": "进度 100% 完成",
        "evidence": {"snapshot": {"persons": []}},
        "status": "pending", "source": "vision", "occurred_at": time.time(),
    })
    db_layer.save_push(conn, {
        "event_id": _EVENT_ID, "severity": "red",
        "targets": ["security_leader"], "summary": "加固测试推送",
    })
    # 脏证据：非 JSON 文本，接口应容错为 {} 而不是 500
    conn.execute(
        "INSERT INTO alerts(alert_id,event_id,alert_type,severity,confidence,"
        "camera_id,location,summary,evidence,status,source,occurred_at) "
        "VALUES(?,?,?,?,?,?,?,?,?,?,?,?)",
        ("ALM-HARDEN-BAD", "", "attack", "red", 0.5, "", "", "脏证据",
         "not-json", "pending", "vision", time.time()))
    conn.commit()
    conn.close()

    srv = uvicorn.Server(uvicorn.Config(app, host="127.0.0.1", port=PORT,
                                        log_level="warning", lifespan="on"))
    thread = threading.Thread(target=srv.run, daemon=True)
    thread.start()
    for _ in range(80):
        try:
            if _request("GET", "/api/v1/health")[0] == 200:
                break
        except (urllib.error.URLError, ConnectionError):
            pass
        time.sleep(0.1)
    else:
        raise RuntimeError("测试服务启动超时")
    yield {"app": app, "db_file": db_file}
    srv.should_exit = True
    thread.join(timeout=10)


@pytest.fixture(autouse=True)
def _clear_login_state(server):
    api_module._LOGIN_FAILS.clear()
    yield
    api_module._LOGIN_FAILS.clear()


def test_session_invalidated_when_user_disabled(server):
    """账号停用后，已签发 token 立即失效（不是等 TTL 到期）。"""
    token = _login("viewer", "viewer123")
    conn = db_layer.connect(server["db_file"])
    try:
        conn.execute("UPDATE users SET enabled=0 WHERE username='viewer'")
        conn.commit()
        status, body = _request("GET", "/api/v1/auth/me", token=token)
        assert status == 401 and body["code"] == 40100
    finally:
        conn.execute("UPDATE users SET enabled=1 WHERE username='viewer'")
        conn.commit()
        conn.close()


def test_session_uses_current_role_after_change(server):
    """角色变更后旧会话即时按新角色鉴权，降权同样立即生效。"""
    token = _login("viewer", "viewer123")
    conn = db_layer.connect(server["db_file"])
    try:
        conn.execute("UPDATE users SET role='admin' WHERE username='viewer'")
        conn.commit()
        status, body = _request("GET", "/api/v1/auth/me", token=token)
        assert status == 200 and body["data"]["role"] == "admin"

        conn.execute("UPDATE users SET role='viewer' WHERE username='viewer'")
        conn.commit()
        status, body = _request("GET", "/api/v1/auth/me", token=token)
        assert status == 200 and body["data"]["role"] == "viewer"
    finally:
        conn.execute("UPDATE users SET role='viewer', enabled=1 "
                     "WHERE username='viewer'")
        conn.commit()
        conn.close()


def test_session_token_not_stored_plaintext(server):
    """数据库只保存会话令牌摘要，登录返回的原始 token 不落库。"""
    token = _login("admin", "admin123")
    conn = db_layer.connect(server["db_file"])
    try:
        rows = [row["token"] for row in conn.execute(
            "SELECT token FROM sessions").fetchall()]
    finally:
        conn.close()
    assert token not in rows
    assert rows and all(len(value) == 64 for value in rows)


def test_pagination_bounds_rejected(server):
    """limit/offset 越界返回 40000，避免负值绕过分页限制拉取全表。"""
    token = _login("admin", "admin123")
    for query in ("limit=0", "limit=201", "limit=-1", "limit=abc",
                  "offset=-1"):
        status, body = _request("GET", f"/api/v1/alerts?{query}", token=token)
        assert status == 400 and body["code"] == 40000, (query, status, body)


def test_like_wildcards_are_literal(server):
    """搜索词中的 % / _ 按字面匹配，不作为通配符放大查询范围。"""
    token = _login("admin", "admin123")
    status, body = _request("GET", "/api/v1/alerts?q=100%25", token=token)
    assert status == 200
    assert body["data"]["total"] == 1
    status, body = _request("GET", "/api/v1/alerts?q=%25", token=token)
    assert status == 200
    assert body["data"]["total"] == 1
    status, body = _request("GET", "/api/v1/alerts?q=_", token=token)
    assert status == 200 and body["data"]["total"] == 0


def test_trace_redacts_modules_by_permission(server):
    """viewer 仅有 event.view：溯源不返回预警/推送明细与事件 detail。"""
    token = _login("viewer", "viewer123")
    status, body = _request("GET", f"/api/v1/events/{_EVENT_ID}/trace",
                            token=token)
    assert status == 200
    data = body["data"]
    assert data["event"]["detail"] == {}
    assert data["alerts"] == [] and data["pushes"] == []
    kinds = {node["kind"] for node in data["timeline"]}
    assert kinds == {"event"}

    status, body = _request("GET", "/api/v1/events?limit=50", token=token)
    assert status == 200
    assert all(record["detail"] == {} for record in body["data"]["records"])


def test_trace_aggregates_for_privileged_role(server):
    """具备各模块权限的角色仍可看到完整链路（回归保护）。"""
    token = _login("admin", "admin123")
    status, body = _request("GET", f"/api/v1/events/{_EVENT_ID}/trace",
                            token=token)
    assert status == 200
    data = body["data"]
    assert len(data["alerts"]) == 1
    assert data["event"]["detail"]["reporter"] == "teacher"
    assert data["pushes"][0]["targets"] == ["security_leader"]


def test_overview_hides_latest_alerts_from_viewer(server):
    """viewer 的总览不返回最新预警明细，避免绕过 alert.view 读取证据。"""
    viewer = _login("viewer", "viewer123")
    status, body = _request("GET", "/api/v1/overview", token=viewer)
    assert status == 200 and body["data"]["latest"] == []

    admin = _login("admin", "admin123")
    status, body = _request("GET", "/api/v1/overview", token=admin)
    assert status == 200 and len(body["data"]["latest"]) >= 1


def test_security_headers_and_csp(server):
    """页面响应包含 CSP / Permissions-Policy；文档页豁免 CSP 以加载 CDN。"""
    status, headers, _ = _request("GET", "/", raw=True)
    assert status == 200
    csp = _hget(headers, "Content-Security-Policy")
    assert "default-src 'self'" in csp and "frame-ancestors 'none'" in csp
    assert "geolocation=()" in _hget(headers, "Permissions-Policy")
    assert _hget(headers, "X-Content-Type-Options") == "nosniff"

    status, headers, _ = _request("GET", "/api/docs", raw=True)
    assert status == 200 and _hget(headers, "Content-Security-Policy") == ""


def test_cors_whitelist(server):
    """仅白名单来源获得 CORS 授权头，未知来源不返回 ACAO。"""
    status, headers, _ = _request(
        "GET", "/api/v1/health", raw=True,
        headers={"Origin": _ALLOWED_ORIGIN})
    assert status == 200
    assert _hget(headers, "Access-Control-Allow-Origin") == _ALLOWED_ORIGIN

    status, headers, _ = _request(
        "GET", "/api/v1/health", raw=True,
        headers={"Origin": "https://evil.example"})
    assert _hget(headers, "Access-Control-Allow-Origin") == ""


def test_body_size_limit(server):
    """超过 max_body_bytes 的请求在进入路由前返回 413。"""
    payload = b"x" * (2 * 1024 * 1024 + 1024)
    status, body = _request("POST", "/api/v1/events/report",
                            raw_data=payload)
    assert status == 413 and body["code"] == 40000


def test_seat_event_requires_integration_token(server):
    """占座接入必须携带正确集成令牌；缺失或错误均为 403。"""
    status, body = _request("POST", "/api/seat_event",
                            body={"seat_id": "T-1", "absent_minutes": 30})
    assert status == 403 and body["code"] == 40300
    status, body = _request("POST", "/api/seat_event",
                            body={"seat_id": "T-1", "absent_minutes": 30},
                            headers={"X-Integration-Token": "wrong"})
    assert status == 403 and body["code"] == 40300
    status, body = _request("POST", "/api/seat_event",
                            body={"seat_id": "T-1", "absent_minutes": 30,
                                  "repeat_count": 1},
                            headers={"X-Integration-Token": "campus-local"})
    assert status == 200 and body["orders"]


def test_user_input_validation(server):
    """账号/密码策略生效：非法用户名、短密码被拒绝，合法输入通过。"""
    token = _login("admin", "admin123")
    status, body = _request("POST", "/api/v1/users", token=token,
                            body={"username": "bad name!", "password": "Abc12345",
                                  "role": "viewer"})
    assert status == 400 and body["code"] == 40000
    status, body = _request("POST", "/api/v1/users", token=token,
                            body={"username": "qa_short_pwd", "password": "Abc123",
                                  "role": "viewer"})
    assert status == 400 and body["code"] == 40000
    status, body = _request("POST", "/api/v1/users", token=token,
                            body={"username": "qa_valid_user", "password": "Abc12345",
                                  "role": "viewer"})
    assert status == 200 and body["data"]["username"] == "qa_valid_user"


def test_corrupt_evidence_does_not_crash(server):
    """历史脏证据（非 JSON）读取容错为 {}，接口仍可用。"""
    token = _login("admin", "admin123")
    status, body = _request("GET", "/api/v1/alerts/ALM-HARDEN-BAD", token=token)
    assert status == 200
    assert body["data"]["evidence"] == {}


def test_vision_rejects_oversized_frames(server):
    """视觉检测帧数超上限直接 400；非数值关键点被过滤而不报错。"""
    token = _login("security", "security123")
    frames = [[] for _ in range(601)]
    status, body = _request("POST", "/api/v1/vision/detect", token=token,
                            body={"frames": frames})
    assert status == 400 and body["code"] == 40000

    poisoned = [[[["x", "y"] for _ in range(17)]]]
    status, body = _request("POST", "/api/v1/vision/detect", token=token,
                            body={"frames": poisoned})
    assert status == 200 and body["data"]["count"] == 0


def test_metrics_and_limiter_capacity_limits():
    """进程内指标与限流器对键数量设上限，避免异常流量导致内存膨胀。"""
    metrics = Metrics()
    for i in range(700):
        metrics.incr(f"counter_{i}")
        metrics.observe(f"route_{i}", 1.0)
    assert len(metrics._counters) <= Metrics._MAX_KEYS + 1
    assert len(metrics._latency) <= Metrics._MAX_KEYS + 1

    limiter = SlidingWindowLimiter(60.0)
    for i in range(SlidingWindowLimiter._MAX_BUCKETS + 500):
        limiter.add(f"ip-{i}", "api")
    assert len(limiter._events) <= SlidingWindowLimiter._MAX_BUCKETS


def test_alert_snapshot_sanitizes_coordinates():
    """证据快照只保留有限数值坐标，字符串/超范围坐标被丢弃。"""
    engine = AlertEngine(load_config())
    malicious = [[[["<script>", 1] for _ in range(17)]]]
    assert engine._snapshot(malicious) == {"persons": []}

    valid = [[[[float(i), float(i + 1)] for i in range(17)]]]
    snapshot = engine._snapshot(valid)
    assert len(snapshot["persons"]) == 1
    assert all(isinstance(value, float) for point in snapshot["persons"][0]
               for value in point)


def test_login_fail_table_is_bounded():
    """登录失败表超过上限后淘汰旧条目，避免用户名洪泛造成内存泄漏。"""
    original = dict(api_module._LOGIN_FAILS)
    api_module._LOGIN_FAILS.clear()
    try:
        for i in range(api_module._MAX_LOGIN_TRACK + 500):
            api_module._LOGIN_FAILS[f"user{i}|127.0.0.1"] = [1, 0.0]
        api_module._prune_login_fails(time.time())
        assert len(api_module._LOGIN_FAILS) <= api_module._MAX_LOGIN_TRACK
    finally:
        api_module._LOGIN_FAILS.clear()
        api_module._LOGIN_FAILS.update(original)
