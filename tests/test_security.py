"""安全与性能优化新特性测试：安全响应头、登录失败限流、接口耗时指标。

新应用实例独立端口 8124，自定义限流阈值保证确定性，与 test_server.py 互不干扰。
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

PORT = 8124
BASE = f"http://127.0.0.1:{PORT}"


def _raw(method: str, path: str, token: str | None = None,
         body: dict | None = None):
    """返回 (status, headers, body)，可断言响应头。"""
    data = json.dumps(body).encode("utf-8") if body is not None else None
    req = urllib.request.Request(BASE + path, data=data, method=method)
    req.add_header("Content-Type", "application/json")
    if token:
        req.add_header("Authorization", "Bearer " + token)
    try:
        with urllib.request.urlopen(req, timeout=30) as resp:
            return resp.status, resp.headers, json.loads(
                resp.read().decode("utf-8"))
    except urllib.error.HTTPError as exc:
        return exc.code, exc.headers or {}, json.loads(exc.read().decode("utf-8"))


def _login(username: str, password: str) -> str:
    status, _, body = _raw("POST", "/api/v1/auth/login",
                           body={"username": username, "password": password})
    assert status == 200 and body["code"] == 0, body
    return body["data"]["token"]


@pytest.fixture(scope="module")
def server(tmp_path_factory):
    cfg = load_config()
    cfg["app"]["db_path"] = str(tmp_path_factory.mktemp("db") / "sec.db")
    cfg["app"]["port"] = PORT
    cfg["app"]["rate_limit"] = {"enabled": True, "login_fail_per_min": 5,
                                "api_per_min": 600}
    app = create_app(cfg)
    config = uvicorn.Config(app, host="127.0.0.1", port=PORT,
                            log_level="warning", lifespan="on")
    server = uvicorn.Server(config)
    thread = threading.Thread(target=server.run, daemon=True)
    thread.start()
    for _ in range(60):
        try:
            status, _, body = _raw("GET", "/api/v1/health")
            if status == 200:
                break
        except (urllib.error.URLError, ConnectionError):
            pass
        time.sleep(0.2)
    else:
        raise RuntimeError("测试服务启动超时")
    yield app
    server.should_exit = True
    thread.join(timeout=10)


@pytest.fixture(autouse=True)
def _reset_limiter(server):
    """每个测试用例前清空限流计数，避免滑窗状态在用例间串扰。"""
    server.state.limiter.reset()


def test_security_headers_present(server):
    """所有响应携带安全头：nosniff / DENY frame / no-referrer。"""
    status, headers, body = _raw("GET", "/api/v1/health")
    assert status == 200
    assert headers.get("X-Content-Type-Options") == "nosniff"
    assert headers.get("X-Frame-Options") == "DENY"
    assert headers.get("Referrer-Policy") == "no-referrer"


def test_login_failure_rate_limit(server):
    """同一 IP 连续登录失败超过阈值后返回 429（防爆破，区别于按用户名的锁定）。"""
    # 用不同用户名避免触发按用户名的 5 次锁定，只测 IP 维度限流
    for i in range(5):
        status, _, body = _raw("POST", "/api/v1/auth/login",
                               body={"username": f"brute{i}", "password": "x"})
        assert status == 401 and body["code"] == 40100, (i, status, body)
    status, _, body = _raw("POST", "/api/v1/auth/login",
                           body={"username": "brute5", "password": "x"})
    assert status == 429 and body["code"] == 42900, (status, body)


def test_metrics_includes_latency(server):
    """指标接口包含按路由的耗时统计（count/avg_ms/max_ms）。"""
    _raw("GET", "/api/v1/health")
    _raw("GET", "/api/v1/health")
    token = _login("admin", "admin123")
    status, _, body = _raw("GET", "/api/v1/metrics", token=token)
    assert status == 200 and body["code"] == 0
    latency = body["data"]["latency"]
    assert "/api/v1/health" in latency
    entry = latency["/api/v1/health"]
    assert entry["count"] >= 2
    assert entry["avg_ms"] >= 0 and entry["max_ms"] >= entry["avg_ms"]


def test_overview_cameras_aggregated_stats(server):
    """总览摄像头卡片含今日预警数与最近预警时间（聚合查询结果一致）。"""
    token = _login("admin", "admin123")
    status, _, body = _raw("GET", "/api/v1/overview", token=token)
    assert status == 200
    cameras = body["data"]["cameras"]
    assert cameras, "种子设备应存在"
    for cam in cameras:
        assert "alerts_today" in cam and isinstance(cam["alerts_today"], int)
        assert "last_alert" in cam
