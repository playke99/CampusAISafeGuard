"""移动端事件上报能力测试：POST /api/v1/events/report。

覆盖：
  - admin 上报成功并落入事件中心，可用 /events/{id}/trace 溯源
  - 参数校验：非法 severity、缺少 location/summary → 400
  - 权限校验：viewer 403、head_teacher 允许、未登录 401
  - 审计留痕：event.report 写入审计日志
"""
from __future__ import annotations

import json
import urllib.error
import urllib.request

import pytest
import uvicorn

from server.api import create_app
from server.core.config import load_config

PORT = 8153
BASE = f"http://127.0.0.1:{PORT}"


def _request(method, path, token=None, body=None):
    data = json.dumps(body).encode() if body is not None else None
    req = urllib.request.Request(BASE + path, data=data, method=method)
    req.add_header("Content-Type", "application/json")
    if token:
        req.add_header("Authorization", "Bearer " + token)
    try:
        with urllib.request.urlopen(req, timeout=30) as resp:
            return resp.status, json.loads(resp.read().decode())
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
    db_file = str(tmp_path_factory.mktemp("db") / "mobile.db")
    cfg["app"]["db_path"] = db_file
    cfg["app"]["port"] = PORT
    app = create_app(cfg)
    config = uvicorn.Config(app, host="127.0.0.1", port=PORT, log_level="error")
    srv = uvicorn.Server(config)
    thread = __import__("threading").Thread(target=srv.run, daemon=True)
    thread.start()
    for _ in range(100):
        try:
            if _request("GET", "/api/v1/health")[0] == 200:
                break
        except Exception:  # noqa: BLE001 - 启动等待
            pass
        __import__("time").sleep(0.1)
    yield
    srv.should_exit = True
    thread.join(timeout=5)


def test_report_success_and_trace(server) -> None:
    token = _login("admin", "admin123")
    status, body = _request("POST", "/api/v1/events/report", token, {
        "severity": "orange", "event_type": "fall",
        "location": "教学楼A栋2层走廊",
        "summary": "学生摔倒，已通知校医",
        "source": "mobile_report", "channel": "miniapp",
    })
    assert status == 200 and body["code"] == 0
    event_id = body["data"]["event_id"]
    assert event_id.startswith("EVT-")

    status, events = _request("GET", "/api/v1/events?limit=50", token)
    assert status == 200
    assert any(r["event_id"] == event_id for r in events["data"]["records"])

    status, trace = _request(
        "GET", f"/api/v1/events/{event_id}/trace", token)
    assert status == 200
    assert trace["data"]["event"]["summary"] == "学生摔倒，已通知校医"
    assert trace["data"]["timeline"][0]["kind"] == "event"


def test_report_validation(server) -> None:
    token = _login("admin", "admin123")
    status, body = _request("POST", "/api/v1/events/report", token, {
        "severity": "purple", "location": "操场", "summary": "x"})
    assert status == 400 and body["code"] == 40000
    status, body = _request("POST", "/api/v1/events/report", token, {
        "severity": "red", "location": "", "summary": ""})
    assert status == 400 and body["code"] == 40000
    status, _ = _request("POST", "/api/v1/events/report", None, {
        "severity": "red", "location": "操场", "summary": "未登录"})
    assert status == 401


def test_report_permissions(server) -> None:
    viewer = _login("viewer", "viewer123")
    status, body = _request("POST", "/api/v1/events/report", viewer, {
        "severity": "yellow", "location": "图书馆", "summary": "访客尝试上报"})
    assert status == 403 and body["code"] == 40300

    teacher = _login("teacher", "teacher123")
    status, body = _request("POST", "/api/v1/events/report", teacher, {
        "severity": "yellow", "location": "图书馆3层",
        "summary": "班主任现场上报"})
    assert status == 200 and body["code"] == 0


def test_report_audited(server) -> None:
    admin = _login("admin", "admin123")
    status, body = _request("GET", "/api/v1/audit", admin)
    assert status == 200
    actions = [row["action"] for row in body["data"]["records"]]
    assert "event.report" in actions
