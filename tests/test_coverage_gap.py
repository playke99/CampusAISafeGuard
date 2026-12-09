# -*- coding: utf-8 -*-
"""补测覆盖率缺口：seat_monitor.reservation / server.core.config /
campus_ai.intercom_service.audio_io 的剩余分支。"""
from __future__ import annotations

import json
from datetime import datetime
from pathlib import Path

import pytest

from campus_ai.intercom_service.audio_io import (
    MicSource, RecordingSpeakerSink, ScriptedMicSource, SpeakerSink)
from seat_monitor.reservation import ReservationStore
from server.core import config as core_config


# ---------------- ReservationStore ----------------

def test_reservation_store_full_cycle(tmp_path: Path) -> None:
    path = tmp_path / "reservations.json"
    store = ReservationStore(path)
    assert store.all() == []

    rec = store.add("S1", "62071234", "10:00", "12:00")
    assert rec["card_no"] == "1234"  # 只保留后4位
    assert len(rec["id"]) == 8
    assert path.exists()  # _save 落盘

    # reload 命中已存在文件的分支
    reloaded = ReservationStore(path)
    assert len(reloaded.all()) == 1

    # active_for 命中时段内
    hit = store.active_for("S1", datetime(2026, 1, 1, 11, 0))
    assert hit is not None and hit["seat_id"] == "S1"
    # 其他座位 / 时段外
    assert store.active_for("S2", datetime(2026, 1, 1, 11, 0)) is None
    assert store.active_for("S1", datetime(2026, 1, 1, 13, 0)) is None

    # remove 命中/未命中
    assert store.remove(rec["id"]) is True
    assert store.remove(rec["id"]) is False


def test_reservation_active_for_skips_malformed(tmp_path: Path) -> None:
    path = tmp_path / "reservations.json"
    path.write_text(json.dumps([
        {"id": "bad", "seat_id": "S1", "card_no": "1234",
         "start": "not-a-time", "end": "12:00", "created_at": ""},
    ]), encoding="utf-8")
    store = ReservationStore(path)
    # 时间格式非法的记录被跳过且不抛异常
    assert store.active_for("S1", datetime(2026, 1, 1, 11, 0)) is None


# ---------------- server.core.config ----------------

def test_resolve_path_variants() -> None:
    assert core_config.resolve_path(None) == ""
    assert core_config.resolve_path("") == ""
    rel = core_config.resolve_path("data/x.db")
    assert Path(rel).is_absolute()
    abs_path = core_config.resolve_path(str(Path("C:/tmp/x.db")))
    assert abs_path == str(Path("C:/tmp/x.db"))


def test_save_load_config_roundtrip(tmp_path: Path) -> None:
    cfg_file = tmp_path / "app.json"
    cfg = core_config.load_config(str(cfg_file))  # 文件不存在 -> DEFAULTS
    assert cfg["app"]["port"] == 8100
    cfg["app"]["port"] = 9999
    core_config.save_config(cfg, str(cfg_file))
    merged = core_config.load_config(str(cfg_file))
    assert merged["app"]["port"] == 9999
    # 深合并保留默认键
    assert "vision" in merged


def test_db_path_and_ensure_dirs(tmp_path: Path) -> None:
    cfg = {
        "app": {
            "db_path": str(tmp_path / "sub" / "db.sqlite"),
            "web_dir": str(tmp_path / "web"),
            "audio_dir": str(tmp_path / "audio"),
        }
    }
    assert core_config.db_path(cfg) == str(tmp_path / "sub" / "db.sqlite")
    core_config.ensure_dirs(cfg)
    assert (tmp_path / "web").is_dir()
    assert (tmp_path / "audio").is_dir()
    assert (tmp_path / "sub").is_dir()


# ---------------- audio_io ----------------

def test_mic_source_requires_sounddevice() -> None:
    # 测试环境未安装 sounddevice -> 明确报错而非 ImportError 泄漏
    with pytest.raises(RuntimeError, match="sounddevice"):
        MicSource()


def test_speaker_sink_requires_pyttsx3() -> None:
    with pytest.raises(RuntimeError, match="pyttsx3"):
        SpeakerSink()


def test_scripted_mic_and_recording_sink() -> None:
    mic = ScriptedMicSource(["a.wav", None])
    assert mic.exhausted() is False
    assert mic.capture() == "a.wav"
    assert mic.capture() is None  # 静音帧
    assert mic.capture() is None  # 脚本耗尽
    assert mic.exhausted() is True

    sink = RecordingSpeakerSink()
    sink.play("警告")
    assert sink.played == ["警告"]
