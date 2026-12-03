"""性能压力冒烟测试：核心算法链路的吞吐与时延基线。

阈值为宽松上限（预留硬件差异余量），用于证明毫秒级响应与线性吞吐，
不是精确基准测试。输出实际测量值供报告引用。
"""
import time

from ai.alert_engine import AlertEngine
from ai.audio.danger_words import DangerWordMatcher
from campus_ai.common.bus import InMemoryBus
from campus_ai.common.push_gateway import RecordingPushGateway
from campus_ai.intercom_service.audio_io import (RecordingSpeakerSink,
                                                 ScriptedMicSource)
from campus_ai.intercom_service.danger_words import DangerWordMatcher as CampusMatcher
from campus_ai.intercom_service.service import IntercomService
from demo import pose_builder

ITERATIONS = 2000


def test_danger_word_matcher_throughput():
    """危险词匹配：全词表（红6+橙7+黄6）对 2000 段文本匹配 < 1s。"""
    matcher = DangerWordMatcher()
    texts = ["你别打我，我错了"] * (ITERATIONS // 2) + ["今天天气不错"] * (ITERATIONS // 2)
    start = time.perf_counter()
    hits = sum(1 for t in texts if matcher.match(t).hit)
    elapsed = time.perf_counter() - start
    assert hits == ITERATIONS // 2
    assert elapsed < 1.0, f"匹配吞吐不足：{ITERATIONS} 段耗时 {elapsed:.3f}s"
    print(f"\n[perf] 危险词匹配 {ITERATIONS} 段: {elapsed*1000:.1f}ms "
          f"({ITERATIONS/elapsed:.0f} 段/s)")


def test_vision_window_analysis_throughput():
    """视觉窗口分析：2000 个攻击姿态窗口分析 < 5s（内存判定无 I/O）。"""
    from server.core.config import load_config
    engine = AlertEngine(load_config())
    frames, camera, location, _ = pose_builder.build("attack")
    start = time.perf_counter()
    count = 0
    for _ in range(ITERATIONS):
        if engine.analyze_vision(frames, camera, location, force=True):
            count += 1
    elapsed = time.perf_counter() - start
    assert count == ITERATIONS
    assert elapsed < 5.0, f"视觉分析吞吐不足：{ITERATIONS} 窗口耗时 {elapsed:.3f}s"
    print(f"\n[perf] 视觉窗口分析 {ITERATIONS} 窗口: {elapsed*1000:.1f}ms "
          f"({ITERATIONS/elapsed:.0f} 窗口/s)")


def test_intercom_end_to_end_latency():
    """对讲端到端：2000 段命中收音的平均处理时延 < 5ms（毫秒级响应）。"""
    gateway = RecordingPushGateway()
    sink = RecordingSpeakerSink()
    bus = InMemoryBus()
    service = IntercomService(
        ScriptedMicSource([]), sink, asr=None,  # type: ignore[arg-type]
        matcher=CampusMatcher(), gateway=gateway, bus=bus,
        device_id="intercom-01", location="图书馆3层",
        deterrence_phrases={"red": "停止", "orange": "冷静", "yellow": "文明"},
        dedupe_seconds=0.0, suppress_seconds=0.0)  # 压测场景关闭防抖，逐段测量
    latencies = []
    for _ in range(ITERATIONS):
        result = service.handle_utterance(transcript="别打我")
        assert result is not None
        latencies.append(result["latency_ms"])
    avg = sum(latencies) / len(latencies)
    p95 = sorted(latencies)[int(len(latencies) * 0.95)]
    assert avg < 5.0, f"端到端平均时延超标：{avg:.2f}ms"
    print(f"\n[perf] 对讲端到端 {ITERATIONS} 段: 平均 {avg:.2f}ms / P95 {p95:.2f}ms")
