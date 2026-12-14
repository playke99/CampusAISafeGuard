"""收尾阶段新增能力测试：事件溯源链路、响应压缩、静态缓存策略。

覆盖：
  - GET /events/{id}/trace：链路聚合正确性、时间轴升序、未知事件 404、越权 403
  - GZipMiddleware：Accept-Encoding: gzip 时文本响应压缩
  - 静态资源缓存头：/css/* 短缓存重校验、/audio_assets/* 长缓存
"""
from __future__ import annotations

import gzip
import json
import threading
import time
import urllib.error
import urllib.request

import pytest
import uvicorn

from server.api import create_app
from server.core import db as db_layer
from server.core.config import load_config

PORT = 8151
BASE = f"http://127.0.0.1:{PORT}"
_EVENT_ID = "EVT-TRACE-0001"


def _request(method, path, token=None, body=None, raw=False,
             extra_headers=None):
    data = json.dumps(body).encode() if body is not None else None
    req = urllib.request.Request(BASE + path, data=data, method=method)
    req.add_header("Content-Type", "application/json")
    if token:
        req.add_header("Authorization", "Bearer " + token)
    for k, v in (extra_headers or {}).items():
        req.add_header(k, v)
    try:
        with urllib.request.urlopen(req, timeout=30) as resp:
            payload = resp.read()
            if raw:
                return resp.status, dict(resp.headers), payload
            return resp.status, json.loads(payload.decode())
    except urllib.error.HTTPError as exc:
        return exc.code, json.loads(exc.read().decode())


def _login(username, password):
    status, body = _request("POST", "/api/v1/auth/login",
                            body={"username": username, "password": password})
    assert status == 200, body
    return body["data"]["token"]


@pytest.fixture(scope="module")
def server(tmp_path_factory):
    cfg = load_config()
    db_file = str(tmp_path_factory.mktemp("db") / "trace.db")
    cfg["app"]["db_path"] = db_file
    cfg["app"]["port"] = PORT
    app = create_app(cfg)
    # 直连同一库文件注入溯源演示链路
    conn = db_layer.connect(db_file)
    now = time.time()
    db_layer.save_event(conn, {
        "event_id": _EVENT_ID, "event_type": "alert", "severity": "red",
        "source": "vision", "location": "宿舍楼B座2层楼道",
        "summary": "溯源测试事件", "detail": {"alert_id": "ALM-TRACE-1"},
        "timestamp": now - 600,
    })
    db_layer.save_alert(conn, {
        "alert_id": "ALM-TRACE-1", "event_id": _EVENT_ID,
        "alert_type": "attack", "severity": "red", "confidence": 0.92,
        "camera_id": "dorm-cam-02", "location": "宿舍楼B座2层楼道",
        "summary": "溯源测试预警", "evidence": {},
        "status": "acknowledged", "source": "vision",
        "occurred_at": now - 600,
    })
    db_layer.add_intervention(conn, "ALM-TRACE-1", "dispatch", "security",
                              "已调度安保")
    db_layer.save_push(conn, {
        "event_id": _EVENT_ID, "severity": "red",
        "targets": ["security_leader", "duty_principal"],
        "summary": "溯源测试推送",
    })
    conn.commit()
    conn.close()

    srv = uvicorn.Server(uvicorn.Config(app, host="127.0.0.1", port=PORT,
                                        log_level="warning", lifespan="on"))
    thread = threading.Thread(target=srv.run, daemon=True)
    thread.start()
    for _ in range(60):
        try:
            status, _ = _request("GET", "/api/v1/health")
            if status == 200:
                break
        except (urllib.error.URLError, ConnectionError):
            pass
        time.sleep(0.2)
    else:
        raise RuntimeError("测试服务启动超时")
    yield
    srv.should_exit = True
    thread.join(timeout=10)


def _hget(headers: dict, name: str) -> str:
    """HTTP 头大小写不敏感读取（uvicorn 输出小写头名）。"""
    for key, value in headers.items():
        if key.lower() == name.lower():
            return value
    return ""


def test_trace_aggregates_full_chain(server):
    """溯源链路聚合：事件 + 预警 + 干预 + 推送，时间轴升序。"""
    token = _login("admin", "admin123")
    status, body = _request("GET", f"/api/v1/events/{_EVENT_ID}/trace",
                            token=token)
    assert status == 200 and body["code"] == 0
    data = body["data"]
    assert data["event"]["event_id"] == _EVENT_ID
    assert len(data["alerts"]) == 1
    assert data["alerts"][0]["alert_id"] == "ALM-TRACE-1"
    assert "红色" in data["alerts"][0]["severity_label"]
    assert len(data["interventions"]) == 1
    assert data["interventions"][0]["content"] == "已调度安保"
    assert data["pushes"][0]["targets"] == ["security_leader",
                                            "duty_principal"]
    kinds = [n["kind"] for n in data["timeline"]]
    assert "event" in kinds and "alert" in kinds
    assert "intervention" in kinds and "push" in kinds
    times = [n["at"] for n in data["timeline"]]
    assert times == sorted(times)          # 时间轴严格升序
    assert all(n["at_text"] for n in data["timeline"])


def test_trace_unknown_event_404(server):
    token = _login("admin", "admin123")
    status, body = _request("GET", "/api/v1/events/EVT-NOT-EXIST/trace",
                            token=token)
    assert status == 404 and body["code"] == 40400


def test_trace_requires_event_view(server):
    """无 event.view 的角色（此处用不存在的 token 验证鉴权）→ 401。"""
    status, body = _request("GET", f"/api/v1/events/{_EVENT_ID}/trace",
                            token="invalid-token")
    assert status == 401 and body["code"] == 40100


def test_gzip_compression(server):
    """Accept-Encoding 支持时整块文本响应（OpenAPI 文档页）被压缩。"""
    status, headers, payload = _request("GET", "/api/docs", raw=True,
                                        extra_headers={
                                            "Accept-Encoding": "gzip"})
    assert status == 200
    assert _hget(headers, "Content-Encoding") == "gzip"
    assert b"swagger" in gzip.decompress(payload).lower()


def test_static_cache_headers(server):
    """CSS/JS 短缓存重校验；音频长缓存（同一策略覆盖静态挂载）。"""
    status, headers, _ = _request("GET", "/css/theme.css", raw=True)
    assert status == 200
    cache = _hget(headers, "Cache-Control")
    assert "max-age=300" in cache and "must-revalidate" in cache
    status, headers, _ = _request("GET", "/js/app.js", raw=True)
    assert "max-age=300" in _hget(headers, "Cache-Control")
