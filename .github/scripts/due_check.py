"""云端到期预检：只用标准库读公开 updates 接口，未到期则跳过装依赖与同步。

语义与 sync_football 一致：ESPN 到期才全量同步；ESPN 未到期时 feeds 仅在
其重试窗口到期才刷新。因此两者都未到期即可安全跳过。预检失败（接口不可达、
响应异常）一律 fail-safe 执行全量同步，不因预检故障错过比赛窗口。
"""
import json
import os
import sys
import time
import urllib.request
from datetime import datetime, timezone

UPDATES_URL = os.environ.get(
    "UPDATES_URL", "https://city-tactics-studio.vercel.app/api/squad/updates/")


def parse_time(value):
    if not value:
        return None
    return datetime.fromisoformat(value.replace("Z", "+00:00"))


def is_due(payload, now):
    """espn.due 为空表示从未排期，按到期处理；feeds.due 为空表示无重试待办。"""
    espn_due = parse_time((payload.get("espn") or {}).get("due"))
    feeds_due = parse_time((payload.get("feeds") or {}).get("due"))
    if espn_due is None or espn_due <= now:
        return True
    return feeds_due is not None and feeds_due <= now


def main():
    now = datetime.now(timezone.utc)
    try:
        request = urllib.request.Request(
            f"{UPDATES_URL}?_={int(time.time())}",
            headers={"Accept": "application/json", "Cache-Control": "no-cache"})
        with urllib.request.urlopen(request, timeout=10) as response:
            payload = json.loads(response.read(100_001))
        due = is_due(payload, now)
        reason = "due" if due else "not-due"
    except Exception as exc:  # 预检不可靠时宁可多跑一次全量同步
        due, reason = True, f"precheck-failed:{type(exc).__name__}"
    print(f"due={str(due).lower()} reason={reason}")
    output = os.environ.get("GITHUB_OUTPUT")
    if output:
        with open(output, "a", encoding="utf-8") as handle:
            handle.write(f"due={str(due).lower()}\n")
    return 0


if __name__ == "__main__":
    sys.exit(main())
