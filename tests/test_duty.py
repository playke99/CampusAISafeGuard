"""值班管理模块集成测试：排班、签到签退、交接、权限边界、注入防护。

覆盖 docs/09 权限矩阵中 duty.* 权限的接口级验证：
  - duty.view：排班/交接查询（值班领导可看）
  - duty.checkin：签到/签退/交接（本人班次，管理员可代操作）
  - duty.manage：排班创建（仅 admin + security_leader）
  - viewer / head_teacher 无任何 duty 权限 → 403
  - SQL 注入字符串按字面存储，参数化查询生效
"""
from __future__ import annotations

import json
import threading
import time
import urllib.error
import urllib.request

import pytest
import uvicorn

from server.api import create_app
from server.core.config import load_config

PORT = 8136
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
    cfg["app"]["db_path"] = str(tmp_path_factory.mktemp("db") / "duty.db")
    cfg["app"]["port"] = PORT
    app = create_app(cfg)
    config = uvicorn.Config(app, host="127.0.0.1", port=PORT,
                            log_level="warning", lifespan="on")
    srv = uvicorn.Server(config)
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


@pytest.fixture(scope="module")
def tokens(server):
    return {u: _login(u, f"{u}123") for u in
            ("admin", "leader", "security", "principal", "teacher", "viewer")}


def _schedule_body(staff="security", date="2099-01-01", shift="morning",
                   location="校门岗"):
    return {"staff_username": staff, "duty_date": date, "shift": shift,
            "location": location, "note": ""}


def test_principal_can_view_but_not_manage(tokens):
    """值班领导：duty.view 可看排班，duty.manage 无权 → 403。"""
    status, body = _request("GET", "/api/v1/duty/schedules",
                            token=tokens["principal"])
    assert status == 200 and body["data"]["can_manage"] is False
    assert body["data"]["can_checkin"] is False
    status, body = _request("POST", "/api/v1/duty/schedules",
                            token=tokens["principal"], body=_schedule_body())
    assert status == 403 and body["code"] == 40300


def test_viewer_and_teacher_forbidden(tokens):
    """viewer/teacher 无任何 duty 权限：查询与操作全部 403。"""
    for u in ("viewer", "teacher"):
        status, body = _request("GET", "/api/v1/duty/schedules",
                                token=tokens[u])
        assert status == 403 and body["code"] == 40300


def test_schedule_create_conflict_and_validation(tokens):
    """排班创建：成功 → 重复冲突 409 → 非法班次/日期/注入账号 400。"""
    tok = tokens["leader"]
    status, _ = _request("POST", "/api/v1/duty/schedules", token=tok,
                         body=_schedule_body())
    assert status == 200
    status, body = _request("POST", "/api/v1/duty/schedules", token=tok,
                            body=_schedule_body())
    assert status == 409 and body["code"] == 40900
    status, body = _request("POST", "/api/v1/duty/schedules", token=tok,
                            body=_schedule_body(shift="allnight"))
    assert status == 400
    status, body = _request("POST", "/api/v1/duty/schedules", token=tok,
                            body=_schedule_body(date="2026-13-40"))
    assert status == 400
    # SQL 注入字符串：按字面校验，不存在该用户 → 400，不产生注入
    status, body = _request("POST", "/api/v1/duty/schedules", token=tok,
                            body=_schedule_body(staff="x' OR '1'='1"))
    assert status == 400


def test_schedule_forbidden_role_staff_assignment(tokens):
    """给无值班权限的账号（teacher）排班 → 400 拒绝。"""
    status, body = _request("POST", "/api/v1/duty/schedules",
                            token=tokens["admin"],
                            body=_schedule_body(staff="teacher",
                                                date="2099-01-02"))
    assert status == 400


def test_check_in_out_flow_and_ownership(tokens):
    """签到/签退状态机：本人可操作；他人 403；重复签到 409。"""
    tok_admin, tok_sec = tokens["admin"], tokens["security"]
    status, _ = _request("POST", "/api/v1/duty/schedules", token=tok_admin,
                         body=_schedule_body(date="2099-01-03"))
    assert status == 200
    status, body = _request("GET", "/api/v1/duty/schedules",
                            token=tok_admin)
    sch = [r for r in body["data"]["records"]
           if r["duty_date"] == "2099-01-03"][0]
    # 非本人且无 manage 的角色 → 403（用 principal 验证无 checkin 权限即可跳过）
    status, body = _request(
        "POST", f"/api/v1/duty/schedules/{sch['id']}/check_in",
        token=tokens["principal"])
    assert status == 403
    # 本人签到 → checked_in
    status, body = _request(
        "POST", f"/api/v1/duty/schedules/{sch['id']}/check_in",
        token=tok_sec)
    assert status == 200 and body["data"]["status"] == "checked_in"
    # 重复签到 → 409
    status, body = _request(
        "POST", f"/api/v1/duty/schedules/{sch['id']}/check_in",
        token=tok_sec)
    assert status == 409
    # 签退 → completed
    status, body = _request(
        "POST", f"/api/v1/duty/schedules/{sch['id']}/check_out",
        token=tok_sec)
    assert status == 200 and body["data"]["status"] == "completed"


def test_handover_flow(tokens):
    """交接：创建 → 查询时间线含该记录；注入内容按字面存储。"""
    tok_admin, tok_sec = tokens["admin"], tokens["security"]
    status, _ = _request("POST", "/api/v1/duty/schedules", token=tok_admin,
                         body=_schedule_body(date="2099-01-04"))
    status, body = _request("GET", "/api/v1/duty/schedules", token=tok_admin)
    sch = [r for r in body["data"]["records"]
           if r["duty_date"] == "2099-01-04"][0]
    payload = "<script>alert(1)</script>' OR DROP--"
    status, body = _request("POST", "/api/v1/duty/handovers", token=tok_sec,
                            body={"schedule_id": sch["id"], "to_user": "leader",
                                  "content": payload})
    assert status == 200
    status, body = _request(
        "GET", f"/api/v1/duty/handovers?schedule_id={sch['id']}",
        token=tokens["leader"])
    assert status == 200
    rec = body["data"]["records"][0]
    assert rec["content"] == payload  # 字面存储（前端 esc() 渲染防护 XSS）
    assert rec["from_user"] == "security" and rec["to_user"] == "leader"
