"""按来源调度。同一来源只允许一批写入，失败时保留上次成功快照。"""
from datetime import timedelta
from http.client import HTTPException

from django.core.exceptions import ObjectDoesNotExist, ValidationError
from django.db import DatabaseError, transaction
from django.utils import timezone

from football.models import Match, Squad, SyncState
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
            games = list(Match.objects.filter(
                source=source, status__in=["scheduled", "live", "finished"],
                kickoff__gt=now-timedelta(minutes=300),
                kickoff__lt=due+timedelta(hours=24)).values("id", "kickoff", "data_fetched_at"))
            # 官方首发是否已抓到以双方正式名单齐全为准，不以同步成功代替。
            sides = {}
            for match_id, side in Squad.objects.filter(
                    match_id__in=[g["id"] for g in games], kind=Squad.Kind.OFFICIAL
            ).values_list("match_id", "side").distinct():
                sides.setdefault(match_id, set()).add(side)
            for game in games:
                kickoff = game["kickoff"]
                for minutes in (-1440, -180, -75, -20, 135):
                    window = kickoff + timedelta(minutes=minutes)
                    if now < window < due:
                        due = window
                # 已进入官方首发窗口（T-75 起）但首发未齐时保持 15 分钟重试，
                # 不得跳到赛后窗口或次日；首发齐全后恢复常规窗口，不再频繁检查。
                # 赛后 300 分钟内首发仍缺失同样重试，逾期后由每日检查兜底补抓。
                if (kickoff - timedelta(minutes=75) <= now < kickoff + timedelta(minutes=300)
                        and len(sides.get(game["id"], ())) < 2):
                    due = min(due, now + timedelta(minutes=15))
                # 加时、延迟完赛或详情晚到时，再给当场一次补查机会。
                if (kickoff + timedelta(minutes=135) <= now < kickoff + timedelta(minutes=300)
                        and game["data_fetched_at"] is None):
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
            due = next_check(source, now)
            # 临近比赛窗口的失败 15 分钟后重试；远离窗口时维持最多 2 小时后重试，
            # 避免数据源长时间故障时高频请求。
            retry = min(due, now + timedelta(minutes=15)) if due <= now + timedelta(minutes=75) \
                else min(due, now + timedelta(hours=2))
            SyncState.objects.update_or_create(
                source=source, defaults={"last_error": reason, "next_check": retry},
            )
        raise SyncError(f"{source}: {reason}，本次写入已回滚，保留上次成功数据。") from None
