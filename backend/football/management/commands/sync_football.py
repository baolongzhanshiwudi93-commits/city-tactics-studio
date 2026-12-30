"""手动或由本机计划任务调用，不依赖前端和 Django 开发服务器。"""
from http.client import HTTPException

from django.conf import settings
from django.core.management.base import BaseCommand, CommandError

from football.services.sync import SyncError, run
from football.services.club_results import supplement
from football.services.feeds import refresh
from football.services.predictions import predict_upcoming
from football.models import SyncState
from django.utils import timezone


class Command(BaseCommand):
    help = "每日同步曼城赛程、名单和赛后详情，默认使用 ESPN 与本地文件。"

    def add_arguments(self, parser):
        parser.add_argument("--source", choices=["auto", "studio", "espn", "api-football"], default="auto")
        parser.add_argument("--due", action="store_true", help="仅在定时窗口或文件变化时执行。")
        parser.add_argument("--scheduled", action="store_true", help="记录云端定时检查心跳。")
        parser.add_argument("--dry-run", action="store_true", help="验证后回滚；远端请求仍消耗配额。")

    def handle(self, *args, **options):
        source = options["source"]
        if source == "api-football" and not settings.API_FOOTBALL_KEY:
            raise CommandError("请在 backend/.env 中设置 API_FOOTBALL_KEY。")
        sources = [source] if source != "auto" else ["studio", "espn"]
        errors = []
        for name in sources:
            try:
                result = run(name, due_only=options["due"], dry_run=options["dry_run"])
                self.stdout.write(f"{name}: {result}")
            except SyncError as exc:
                errors.append(str(exc))
                result = "error"
                if name == "espn" and not options["dry_run"]:
                    try:
                        self.stdout.write(f"曼城官网补比分：{supplement()} 场，仍将重试 ESPN。")
                    except (OSError, HTTPException, ValueError) as fallback_error:
                        self.stderr.write(f"官网暂不可用：{type(fallback_error).__name__}")
            if name == "espn" and not options["dry_run"]:
                messages = refresh(retry_only=result == "skip")
                for message in messages:
                    self.stdout.write(message)
                if any(m.startswith("press:") and m.endswith(": ok") for m in messages):
                    predict_upcoming()
        if options["scheduled"] and not options["dry_run"]:
            # 心跳在失败时也记录：区分“定时任务没跑”与“跑了但数据源失败”。
            # last_success 表示最近一次定时运行完成时间，失败类别看 last_error。
            espn_state = SyncState.objects.filter(pk="espn").first()
            SyncState.objects.update_or_create(pk="scheduler", defaults={
                "last_success": timezone.now(),
                "next_check": espn_state.next_check if espn_state else None,
                "last_error": "SyncError" if errors else ""})
        if errors:
            raise CommandError("; ".join(errors))
