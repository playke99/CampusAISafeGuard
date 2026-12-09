"""进程内指标：接口调用、场景运行、干预次数、按路由耗时统计。"""
from __future__ import annotations

import threading
import time


class Metrics:
    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._counters: dict[str, int] = {}
        self._latency: dict[str, dict[str, float]] = {}
        self._started = time.time()

    def incr(self, key: str, n: int = 1) -> None:
        with self._lock:
            self._counters[key] = self._counters.get(key, 0) + n

    def observe(self, key: str, ms: float) -> None:
        """记录一次请求耗时（毫秒），供按路由统计 avg/max。"""
        with self._lock:
            entry = self._latency.setdefault(
                key, {"count": 0, "total_ms": 0.0, "max_ms": 0.0})
            entry["count"] += 1
            entry["total_ms"] += ms
            entry["max_ms"] = max(entry["max_ms"], ms)

    def snapshot(self) -> dict:
        with self._lock:
            return {
                "uptime_sec": round(time.time() - self._started, 1),
                "started_at": self._started,
                "counters": dict(sorted(self._counters.items())),
                "latency": {
                    key: {"count": int(e["count"]),
                          "avg_ms": round(e["total_ms"] / e["count"], 2),
                          "max_ms": round(e["max_ms"], 2)}
                    for key, e in sorted(self._latency.items())
                },
            }


METRICS = Metrics()
