"""接口访问限流：按 IP 滑窗计数（线程安全，进程内存实现）。

登录接口单独统计"失败尝试"桶，防爆破；其余 API 统计通用桶防爬。
窗口内事件自动过期清理，计数与追加共用同一剪枝逻辑。
"""
from __future__ import annotations

import threading
import time


class SlidingWindowLimiter:
    def __init__(self, window_seconds: float = 60.0) -> None:
        self.window = window_seconds
        self._lock = threading.Lock()
        self._events: dict[tuple[str, str], list[float]] = {}

    def _prune(self, bucket: str, key: str, now: float) -> list[float]:
        events = [t for t in self._events.get((bucket, key), [])
                  if now - t < self.window]
        self._events[(bucket, key)] = events
        return events

    def count(self, key: str, bucket: str = "default") -> int:
        with self._lock:
            return len(self._prune(bucket, key, time.time()))

    def add(self, key: str, bucket: str = "default") -> None:
        with self._lock:
            events = self._prune(bucket, key, time.time())
            events.append(time.time())

    def reset(self) -> None:
        """清空全部计数（测试隔离与运维排障用）。"""
        with self._lock:
            self._events.clear()
