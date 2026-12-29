"""按来源调度。同一来源只允许一批写入，失败时保留上次成功快照。"""
from datetime import timedelta
from http.client import HTTPException

from django.core.exceptions import ObjectDoesNotExist, ValidationError
from django.db import DatabaseError, transaction
from django.utils import timezone

from football.models import Match, SyncState
from . import api_football, espn, studio
from .lineups import digest
from .predictions import predict_upcoming


class SyncError(Exception):
    """仅携带可安全记录的失败原因。"""


def next_check(source, now):
    """每日八点、赛前预测与官方首发窗口、赛后补查。"""
    local = timezone.localtime(now)
    if source in ("studio", espn.SOURCE):
        morning = local.replace(hour=8, minute=0, second=0, microsecond=0)
        due = morning if local < morning else morning + timedelta(days=1)
        if source == espn.SOURCE:
            games = Match.objects.filter(source=source, status__in=["scheduled", "live"],
                                         kickoff__gt=now-timedelta(minutes=135),
                                         kickoff__lt=due+timedelta(hours=24))
            for kickoff in games.values_list("kickoff", flat=True):
                for minutes in (-1440, -180, -75, -20, 135):
                    window = kickoff + timedelta(minutes=minutes)
                    if now < window < due:
                        due = window
            # 加时、延迟完赛或详情晚到时，再给当场一次补查机会。
            recent = Match.objects.filter(source=source, kickoff__lte=now-timedelta(minutes=135),
                                          kickoff__gt=now-timedelta(minutes=300),
                                          status__in=["scheduled", "live", "finished"],
                                          data_fetched_at__isnull=True)
            for kickoff in recent.values_list("kickoff", flat=True):
                due = min(due, kickoff + timedelta(minutes=300))
        return due
    scheduled = local.replace(hour=local.hour // 8 * 8, minute=0, second=0, microsecond=0)
    due = scheduled + timedelta(hours=8)
    matches = Match.objects.filter(source=source, status__in=[Match.Status.SCHEDULED, Match.Status.LIVE],
                                   kickoff__gt=now - timedelta(hours=4))
    for kickoff in matches.values_list("kickoff", flat=True):
        for minutes in (-60, -45, -30, -15, 0, 135, 180):
            check = kickoff + timedelta(minutes=minutes)
            if now < check < due:
                due = check
    return due


def run(source, *, due_only=False, dry_run=False):
    now = timezone.now()
    signature = ""
    try:
        state = SyncState.objects.filter(pk=source).first()
        if source == "studio":
            payload = studio.read_files()
            signature = digest(payload)
        if due_only and state and state.next_check and now < state.next_check:
            if state.file_digest == signature:
                return "skip"
        if source == api_football.SOURCE:
            payload = api_football.fetch(now)
        elif source == espn.SOURCE:
            payload = espn.fetch(now)

        with transaction.atomic():
            locked, _ = SyncState.objects.select_for_update().get_or_create(source=source)
            if locked.last_success and locked.last_success >= now:
                return "skip"
            if source == "studio":
                created = studio.sync_files(*payload) if not due_only or signature != locked.file_digest else 0
            elif source == espn.SOURCE:
                created = espn.apply(*payload)
                created += predict_upcoming()
            else:
                created = api_football.apply(*payload)
            locked.last_success = now
            locked.file_digest = signature
            locked.next_check = next_check(source, now)
            locked.last_error = ""
            locked.save()
            if dry_run:
                transaction.set_rollback(True)
        return f"snapshots={created}, dry_run={dry_run}, next={timezone.localtime(locked.next_check):%Y-%m-%d %H:%M}"
    except (OSError, HTTPException, DatabaseError, ValueError, TypeError, KeyError,
            IndexError, AttributeError, ObjectDoesNotExist, ValidationError) as exc:
        reason = type(exc).__name__
        if not dry_run:
            SyncState.objects.update_or_create(
                source=source, defaults={"last_error": reason, "next_check": min(next_check(source, now), now + timedelta(hours=2))},
            )
        raise SyncError(f"{source}: {reason}，本次写入已回滚，保留上次成功数据。") from None
