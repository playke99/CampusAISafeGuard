"""数据库工具脚本冒烟测试：db_setup 全流程搭建 + db_check 全量检查。

在临时数据库上端到端执行两个运维脚本，验证产物结构与检查输出，
同时覆盖 scripts 目录的语句（此前覆盖率 0%）。
"""
import sqlite3
import sys

from scripts import db_check, db_setup


def _run(fn, argv):
    old = sys.argv
    sys.argv = argv
    try:
        try:
            fn()
        except SystemExit as exc:
            return exc.code or 0
        return 0
    finally:
        sys.argv = old


def test_db_setup_full_pipeline(tmp_path):
    target = tmp_path / "setup_test.db"
    code = _run(db_setup.main, ["db_setup.py", "--db", str(target),
                                "--reset", "--demo-data"])
    assert code == 0
    conn = sqlite3.connect(str(target))
    try:
        tables = {r[0] for r in conn.execute(
            "SELECT name FROM sqlite_master WHERE type='table'")}
        assert {"users", "alerts", "events", "devices"} <= tables
        users = conn.execute("SELECT COUNT(*) FROM users").fetchone()[0]
        devices = conn.execute("SELECT COUNT(*) FROM devices").fetchone()[0]
        alerts = conn.execute("SELECT COUNT(*) FROM alerts").fetchone()[0]
        assert users >= 5 and devices >= 10      # 种子数据
        assert alerts >= 3                        # 演示预警
        assert conn.execute("PRAGMA integrity_check").fetchone()[0] == "ok"
    finally:
        conn.close()


def test_db_setup_without_demo_data(tmp_path):
    target = tmp_path / "nodemo.db"
    code = _run(db_setup.main, ["db_setup.py", "--db", str(target), "--reset"])
    assert code == 0
    conn = sqlite3.connect(str(target))
    try:
        alerts = conn.execute("SELECT COUNT(*) FROM alerts").fetchone()[0]
        assert alerts == 0                        # 无演示数据
    finally:
        conn.close()


def test_db_check_all_dimensions(tmp_path):
    target = tmp_path / "check_test.db"
    assert _run(db_setup.main, ["db_setup.py", "--db", str(target),
                                "--reset", "--demo-data"]) == 0
    db_check.ISSUES.clear()
    code = _run(db_check.main, ["db_check.py", "--db", str(target), "--fix"])
    # 干净新库不应有阻断项 → 退出码 0
    assert code == 0
    assert db_check.ISSUES, "检查产物非空"
    # 干净库恒有的评审记录：安全（文件权限说明）与一致性（评审决策）
    categories = {i["category"] for i in db_check.ISSUES}
    assert {"security", "consistency"} <= categories
    blocking = [i for i in db_check.ISSUES
                if i["severity"] in ("high", "medium") and i["status"] == "open"]
    assert not blocking
