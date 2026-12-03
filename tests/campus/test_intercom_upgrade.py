"""对讲模块升级测试：告警去抖、防自激暂停收音、毫秒级时延测量。

对应 docs/04 第 3.5 节老师指导优化点：
1. 同设备同级别告警在去抖窗口内不重复触发（防处置端刷屏）；
2. 播放制止话术时暂停收音，防止设备拾取自身播放造成自激误触发；
3. 端到端处理时延进入结果，验证毫秒级响应。
"""
from campus_ai.common.bus import InMemoryBus, TOPIC_ALERT
from campus_ai.common.push_gateway import RecordingPushGateway
from campus_ai.intercom_service.audio_io import (RecordingSpeakerSink,
                                                 ScriptedMicSource)
from campus_ai.intercom_service.danger_words import DangerWordMatcher
from campus_ai.intercom_service.service import IntercomService

PHRASES = {"red": "请立即停止危险行为！", "orange": "请立即停止，保持冷静！",
           "yellow": "请文明用语。"}


class FakeClock:
    """可注入的确定性时钟，避免测试依赖真实睡眠。"""

    def __init__(self, start: float = 1000.0) -> None:
        self.now = start

    def __call__(self) -> float:
        return self.now

    def advance(self, seconds: float) -> None:
        self.now += seconds


def _service(clock: FakeClock, **overrides):
    gateway = RecordingPushGateway()
    sink = RecordingSpeakerSink()
    bus = InMemoryBus()
    kwargs = dict(dedupe_seconds=60.0, suppress_seconds=3.0, now_fn=clock)
    kwargs.update(overrides)
    service = IntercomService(
        ScriptedMicSource([]), sink, asr=None,  # type: ignore[arg-type]
        matcher=DangerWordMatcher(), gateway=gateway, bus=bus,
        device_id="intercom-01", location="图书馆3层",
        deterrence_phrases=PHRASES, **kwargs)
    return service, gateway, sink, bus


def test_dedup_same_severity_within_window():
    """同级别告警在 60s 去抖窗口内只触发一次。"""
    clock = FakeClock()
    service, gateway, sink, bus = _service(clock)
    first = service.handle_utterance(transcript="别打我")
    assert first is not None
    clock.advance(10)
    second = service.handle_utterance(transcript="别打我，求你了")
    assert second is None                      # 去抖：不再产生事件
    assert len(gateway.records) == 1           # 只推送了一次
    assert len(bus.events_of(TOPIC_ALERT)) == 2  # 告警 + 制止，各一条


def test_dedup_expires_after_window():
    """超过去抖窗口后同级别告警重新触发。"""
    clock = FakeClock()
    service, gateway, _, _ = _service(clock)
    assert service.handle_utterance(transcript="别打我") is not None
    clock.advance(61)
    assert service.handle_utterance(transcript="别打我") is not None
    assert len(gateway.records) == 2


def test_dedup_does_not_block_other_severity():
    """去抖按级别独立：橙色去抖期间红色仍可触发。"""
    clock = FakeClock()
    service, gateway, _, _ = _service(clock)
    assert service.handle_utterance(transcript="别打我") is not None   # orange
    clock.advance(5)  # 越过防自激窗口，仍在橙色去抖窗口内
    assert service.handle_utterance(transcript="救命") is not None     # red 不受阻
    assert len(gateway.records) == 2


def test_latency_ms_reported_and_millisecond_level():
    """结果包含端到端时延，且内存链路为毫秒级。"""
    clock = FakeClock()
    service, _, _, _ = _service(clock)
    result = service.handle_utterance(transcript="救命")
    assert result is not None
    assert isinstance(result["latency_ms"], float)
    assert result["latency_ms"] < 50.0  # 内存链路毫秒级（留充足余量）


def test_self_excitation_suppression_after_deterrence():
    """播放制止话术后 suppress_seconds 内暂停处理收音，防自激。"""
    clock = FakeClock()
    service, gateway, sink, _ = _service(clock)
    result = service.handle_utterance(transcript="救命")
    assert result is not None and sink.played == [PHRASES["red"]]
    clock.advance(1.0)  # 暂停窗口内：即使是新的危险词也不处理
    assert service.handle_utterance(transcript="打死你") is None
    assert len(gateway.records) == 1


def test_suppression_expires():
    """暂停窗口结束后恢复处理。"""
    clock = FakeClock()
    service, gateway, _, _ = _service(clock)
    assert service.handle_utterance(transcript="救命") is not None
    clock.advance(3.5)  # 超过 3s 暂停窗口
    assert service.handle_utterance(transcript="打死你") is not None
    assert len(gateway.records) == 2
