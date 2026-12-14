"""接口访问限流：按 IP 滑窗计数（线程安全，进程内存实现）。

登录接口单独统计"失败尝试"桶，防爆破；其余 API 统计通用桶防爬。
窗口内事件自动过期清理，计数与追加共用同一剪枝逻辑。
"""
from __future__ import annotations

import threading
import time


class SlidingWindowLimiter:
    _MAX_BUCKETS = 4096   # 上限保护：异常来源 IP 洪泛时不无限占用内存

    def __init__(self, window_seconds: float = 60.0) -> None:
        self.window = window_seconds
        self._lock = threading.Lock()
        self._events: dict[tuple[str, str], list[float]] = {}

    def _prune(self, bucket: str, key: str, now: float) -> list[float]:
        events = [t for t in self._events.get((bucket, key), [])
                  if now - t < self.window]
        self._events[(bucket, key)] = events
        return events

    def _sweep(self, now: float) -> None:
        """容量超限时先清理过期桶，仍超限则淘汰最早条目，保证内存上限。"""
        if len(self._events) <= self._MAX_BUCKETS:
            return
        expired = [k for k, events in self._events.items()
                   if not events or now - events[-1] >= self.window]
        for k in expired:
            self._events.pop(k, None)
        while len(self._events) > self._MAX_BUCKETS:
            self._events.pop(next(iter(self._events)), None)

    def count(self, key: str, bucket: str = "default") -> int:
        with self._lock:
            return len(self._prune(bucket, key, time.time()))

    def add(self, key: str, bucket: str = "default") -> None:
        with self._lock:
            now = time.time()
            events = self._prune(bucket, key, now)
            events.append(now)
            self._sweep(now)

    def reset(self) -> None:
        """清空全部计数（测试隔离与运维排障用）。"""
        with self._lock:
            self._events.clear()
