"""认证与权限：PBKDF2 密码哈希、会话 token、角色权限点（RBAC）。

权限点（分类分级）：
  ── 页面浏览（view 类）──
  alert.view      查看预警        event.view      查看事件
  event.report    现场事件上报    order.view      查看工单
  push.view       查看推送        device.view     查看设备
  ── 数据访问（运行/审计数据）──
  metrics.view    指标查看        audit.view      审计查看
  ── 功能操作（业务动作）──
  alert.handle    受理 / 干预 / 关闭预警
  scenario.run    运行演示场景    vision.detect   调用视觉检测接口
  order.close     工单闭环
  ── 配置修改（系统配置）──
  device.manage   设备管理        user.manage     用户管理
  config.danger_words  危险词库热更新
  ── 值班管理模块（v2.3 新增）──
  duty.view       查看排班        duty.checkin    值班签到签退/交接
  duty.manage     排班配置（增删班次）

角色层级：security_staff ⊂ security_leader ⊂ admin（严格继承递增）；
head_teacher / duty_principal / viewer 为业务叶子角色，不参与继承链。
"""
from __future__ import annotations

import hashlib
import hmac
import os
import sqlite3
import time
import uuid

_ITERATIONS = 100_000


def hash_password(password: str, salt: bytes | None = None) -> str:
    salt = salt or os.urandom(16)
    dk = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt, _ITERATIONS)
    return f"pbkdf2${_ITERATIONS}${salt.hex()}${dk.hex()}"


def verify_password(password: str, stored: str) -> bool:
    try:
        _, iters, salt_hex, hash_hex = stored.split("$")
        iterations = int(iters)
        # 迭代次数来自数据库，限制合法区间，避免被篡改为超大值造成 CPU 拒绝服务
        if not 1_000 <= iterations <= 1_000_000:
            return False
        dk = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"),
                                 bytes.fromhex(salt_hex), iterations)
        return hmac.compare_digest(dk.hex(), hash_hex)
    except (ValueError, TypeError):
        return False


def _token_digest(token: str) -> str:
    """会话令牌摘要：数据库只保存 SHA-256，泄露库文件也无法直接复用令牌。"""
    return hashlib.sha256(token.encode("utf-8")).hexdigest()


def create_session(conn: sqlite3.Connection, username: str, role: str,
                   ttl: int) -> str:
    token = uuid.uuid4().hex
    now = time.time()
    conn.execute("DELETE FROM sessions WHERE expires_at < ?", (now,))
    conn.execute(
        "INSERT INTO sessions(token,username,role,created_at,expires_at) "
        "VALUES(?,?,?,?,?)",
        (_token_digest(token), username, role, now, now + ttl))
    conn.commit()
    return token


def resolve_session(conn: sqlite3.Connection, token: str) -> dict | None:
    """校验会话：令牌按摘要匹配，同时复核账号启用状态与当前角色。"""
    if not token:
        return None
    digest = _token_digest(token)
    row = conn.execute(
        "SELECT s.username, s.role AS session_role, s.expires_at, "
        "u.role AS user_role, u.enabled FROM sessions s "
        "LEFT JOIN users u ON u.username = s.username WHERE s.token=?",
        (digest,)).fetchone()
    if not row or row["expires_at"] < time.time():
        return None
    if not row["enabled"] or not row["user_role"]:
        return None
    role = row["user_role"]
    if role != row["session_role"]:
        # 角色变更后即时以数据库为准，并同步会话行，避免脏数据继续被引用
        conn.execute("UPDATE sessions SET role=? WHERE token=?",
                     (role, digest))
        conn.commit()
    return {"username": row["username"], "role": role}


def drop_session(conn: sqlite3.Connection, token: str) -> None:
    conn.execute("DELETE FROM sessions WHERE token=?", (_token_digest(token),))
    conn.commit()


ROLE_PERMISSIONS: dict[str, set[str]] = {
    "admin": {"alert.view", "alert.handle", "scenario.run", "vision.detect",
              "event.view", "event.report", "order.view", "order.close",
              "violation.view", "push.view", "device.view", "device.manage",
              "user.manage", "metrics.view", "audit.view",
              "config.danger_words", "duty.view", "duty.checkin", "duty.manage"},
    "security_leader": {"alert.view", "alert.handle", "scenario.run",
                        "vision.detect", "event.view", "event.report",
                        "order.view", "order.close", "violation.view",
                        "push.view", "device.view", "metrics.view",
                        "audit.view", "config.danger_words",
                        "duty.view", "duty.checkin", "duty.manage"},
    "security_staff": {"alert.view", "alert.handle", "scenario.run",
                       "vision.detect", "event.view", "event.report",
                       "order.view", "order.close", "violation.view",
                       "push.view", "device.view", "metrics.view",
                       "duty.view", "duty.checkin"},
    "duty_principal": {"alert.view", "alert.handle", "event.view",
                       "event.report", "violation.view", "push.view",
                       "metrics.view", "duty.view"},
    "head_teacher": {"alert.view", "event.view", "event.report",
                     "violation.view", "push.view"},
    "viewer": {"event.view"},
}

ROLE_LABELS = {
    "admin": "系统管理员",
    "security_leader": "安保负责人",
    "security_staff": "安保值班员",
    "duty_principal": "值班领导",
    "head_teacher": "班主任",
    "viewer": "演示访客",
}


def has_permission(role: str, permission: str) -> bool:
    return permission in ROLE_PERMISSIONS.get(role, set())


def permissions_of(role: str) -> list[str]:
    return sorted(ROLE_PERMISSIONS.get(role, set()))
