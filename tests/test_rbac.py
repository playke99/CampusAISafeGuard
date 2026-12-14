# -*- coding: utf-8 -*-
"""RBAC 校验规则测试：权限矩阵、继承链、接口权限目录、派发角色、最小权限。

将 docs/09 的角色权限约定固化为自动化校验：
  1. 权限矩阵与预期完全一致（无溢出、无缺失）
  2. security_staff ⊂ security_leader ⊂ admin 严格继承链
  3. api.py 全部 require("...") 权限引用 ⊆ 权限目录
  4. 告警派发角色（config dispatch_roles）⊆ 已定义角色
  5. 前端导航权限 ⊆ 权限目录，且 admin 全覆盖
  6. 最小可用原则抽查（叶子角色无越权）
"""
from __future__ import annotations

import re
from pathlib import Path

from server.core.auth import (ROLE_LABELS, ROLE_PERMISSIONS, has_permission,
                              permissions_of)
from server.core.config import load_config

ROOT = Path(__file__).resolve().parents[1]

# ---------- 权限目录（与 docs/09 一致，共 19 项） ----------
CATALOG = {
    "alert.view", "event.view", "event.report", "order.view", "violation.view",
    "push.view", "device.view",                     # 页面浏览
    "metrics.view", "audit.view",                   # 数据访问
    "alert.handle", "scenario.run", "vision.detect",
    "order.close",                                  # 功能操作
    "device.manage", "user.manage", "config.danger_words",  # 配置修改
    "duty.view", "duty.checkin", "duty.manage",     # 值班管理
}

# ---------- 预期权限矩阵（单一事实源，变更需同步 docs/09） ----------
EXPECTED = {
    "admin": CATALOG,
    "security_leader": CATALOG - {"device.manage", "user.manage"},
    "security_staff": CATALOG - {"device.manage", "user.manage",
                                 "audit.view", "config.danger_words",
                                 "duty.manage"},
    "duty_principal": {"alert.view", "alert.handle", "event.view",
                       "event.report", "violation.view", "push.view",
                       "metrics.view", "duty.view"},
    "head_teacher": {"alert.view", "event.view", "event.report",
                     "violation.view", "push.view"},
    "viewer": {"event.view"},
}


def test_role_matrix_matches_expected() -> None:
    """每个角色的实际权限集合与预期完全一致——无溢出、无缺失。"""
    assert set(ROLE_PERMISSIONS) == set(EXPECTED) == set(ROLE_LABELS)
    for role, expected in EXPECTED.items():
        actual = ROLE_PERMISSIONS[role]
        missing = expected - actual
        overflow = actual - expected
        assert not missing, f"{role} 权限缺失: {missing}"
        assert not overflow, f"{role} 权限溢出: {overflow}"
        assert set(permissions_of(role)) == expected
        for perm in expected:
            assert has_permission(role, perm)


def test_catalog_covers_all_role_permissions() -> None:
    """权限目录覆盖全部角色权限，无目录外权限点。"""
    for role, perms in ROLE_PERMISSIONS.items():
        extra = perms - CATALOG
        assert not extra, f"{role} 存在目录外权限: {extra}"


def test_inheritance_chain() -> None:
    """security_staff ⊂ security_leader ⊂ admin 严格递增继承。"""
    staff = ROLE_PERMISSIONS["security_staff"]
    leader = ROLE_PERMISSIONS["security_leader"]
    admin = ROLE_PERMISSIONS["admin"]
    assert staff < leader < admin  # 严格真子集链


def test_api_permission_references_in_catalog() -> None:
    """api.py 全部 require(\"...\") 权限引用均在权限目录内。"""
    src = (ROOT / "server" / "api.py").read_text(encoding="utf-8")
    referenced = set(re.findall(r'require\("([^"]+)"\)', src))
    assert referenced, "api.py 未解析到任何权限引用"
    unknown = referenced - CATALOG
    assert not unknown, f"接口引用了目录外权限: {unknown}"


def test_dispatch_roles_defined() -> None:
    """告警派发目标角色全部已定义，不存在悬空角色。"""
    cfg = load_config()
    dispatch = cfg["alert"]["dispatch_roles"]
    for severity, roles in dispatch.items():
        for role in roles:
            assert role in ROLE_PERMISSIONS, \
                f"{severity} 级派发角色 {role} 未定义"


def test_frontend_nav_permissions() -> None:
    """前端导航所需权限 ⊆ 目录，且 admin 全部可访问。"""
    nav_perms = {"event.view", "alert.view", "order.view",
                 "device.view", "user.manage", "audit.view", "metrics.view"}
    assert nav_perms <= CATALOG
    for perm in nav_perms:
        assert has_permission("admin", perm)


def test_least_privilege_spot_checks() -> None:
    """最小可用原则抽查：叶子角色无越权。"""
    # viewer 仅可浏览事件
    assert ROLE_PERMISSIONS["viewer"] == {"event.view"}
    # head_teacher 不可处置预警、不可改配置
    assert not (ROLE_PERMISSIONS["head_teacher"] &
                {"alert.handle", "config.danger_words", "user.manage"})
    # security_staff 无审计、无配置修改
    assert not (ROLE_PERMISSIONS["security_staff"] &
                {"audit.view", "config.danger_words",
                 "device.manage", "user.manage"})
    # duty_principal 应急视角：无工单/设备/用户配置/排班操作
    assert not (ROLE_PERMISSIONS["duty_principal"] &
                {"order.view", "order.close", "device.view",
                 "device.manage", "user.manage", "audit.view",
                 "duty.checkin", "duty.manage"})
    # 危险词库热更新仅 admin + security_leader
    holders = {r for r, p in ROLE_PERMISSIONS.items()
               if "config.danger_words" in p}
    assert holders == {"admin", "security_leader"}
    # 排班配置仅 admin + security_leader
    managers = {r for r, p in ROLE_PERMISSIONS.items()
                if "duty.manage" in p}
    assert managers == {"admin", "security_leader"}
