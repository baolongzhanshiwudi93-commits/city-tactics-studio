"""球员赛后数据卡：ESPN summary 实际字段 + 本站规则评分。

2026-12-30 实测埃弗顿 0-0 曼城（event 401879192）：rosters[].stats 仅有
appearances/foulsCommitted/foulsSuffered/ownGoals/redCards/subIns/yellowCards/
goalsConceded/shotsFaced/goalAssists/shotsOnTarget/totalGoals/totalShots/
offsides（非门将）/saves（门将）。ESPN 不提供每名球员的传球、触球、关键传球、
过人、对抗、抢断、拦截、解围与触球坐标，故不编造、不做真实热力图。
出场时间由 keyEvents 换人/红牌分钟推导（全场按 90 分钟计）。
结果存 FeedSnapshot(key=player-stats:<external_id>)，无需新表与 migration；
由 feeds.refresh 在现有云端同步里补抓，失败保留旧快照。背后无 AI 可跑。
"""
import re
from datetime import timedelta

from django.utils import timezone

from football.models import FeedSnapshot, Match
from . import espn

STAT_KEYS = ("totalGoals", "goalAssists", "yellowCards", "redCards", "ownGoals",
             "totalShots", "shotsOnTarget", "offsides", "foulsCommitted",
             "foulsSuffered", "saves", "goalsConceded")
FULL_MATCH = 90


def _minute(display):
    match = re.match(r"(\d+)", display or "")
    return int(match.group(1)) if match else None


def _minutes(row, events, pid):
    """首发从 0 计、替补从换上分钟计，被换下/红牌截断；未出场返回 0。"""
    stats = {s["name"]: s.get("value") for s in row.get("stats") or []}
    if not stats.get("appearances"):
        return 0
    start = 0 if row.get("starter") else None
    end = FULL_MATCH
    for event in events:
        minute = _minute((event.get("clock") or {}).get("displayValue"))
        if minute is None:
            continue
        participants = [str((p.get("athlete") or {}).get("id"))
                        for p in event.get("participants") or []]
        kind = (event.get("type") or {}).get("type")
        if kind == "substitution" and participants[:1] == [pid]:
            start = minute
        elif kind == "substitution" and participants[1:2] == [pid]:
            end = minute
        elif kind == "red-card" and participants[:1] == [pid]:
            end = minute
    if start is None:
        return 0
    return max(0, min(end, FULL_MATCH) - start)


def rating(position, stats, minutes):
    """本站评分：6.0 基准、位置权重、4.0–10.0 上下限，确定性规则。

    不是懂球帝/ESPN 评分；页面须标注“本站评分”。
    """
    def n(key):
        return stats.get(key) or 0
    score = 6.0
    score += n("totalGoals") * (1.2 if position in ("GK", "DF") else 1.0)
    score += n("goalAssists") * 0.7
    score += min(n("shotsOnTarget") * 0.12, 0.48)
    score += min(n("totalShots") * 0.03, 0.15)
    score += min(n("foulsSuffered") * 0.04, 0.2)
    score -= min(n("foulsCommitted") * 0.05, 0.25)
    score -= n("yellowCards") * 0.3
    score -= n("redCards") * 1.2
    score -= n("ownGoals") * 1.0
    score -= min(n("offsides") * 0.05, 0.15)
    if position == "GK":
        score += min(n("saves") * 0.18, 1.08)
        score -= n("goalsConceded") * 0.35
        if not n("goalsConceded") and minutes >= 60:
            score += 0.6
    elif position == "DF":
        score -= n("goalsConceded") * 0.15
        if not n("goalsConceded") and minutes >= 60:
            score += 0.3
    return round(max(4.0, min(10.0, score)), 1)


def parse_summary(data):
    """只保留出场球员与 ESPN 实际提供的字段，缺失字段不补造。"""
    events = data.get("keyEvents") or []
    sides = {}
    for team in data.get("rosters") or []:
        team_id = espn.identity(team["team"])
        side = "city" if team_id == espn.CITY else "opp"
        players = []
        for row in team.get("roster") or []:
            raw = {s["name"]: s.get("value") for s in row.get("stats") or []}
            if not raw.get("appearances"):
                continue
            pid = espn.identity(row["athlete"])
            stats = {k: int(raw[k]) for k in STAT_KEYS if raw.get(k) is not None}
            minutes = _minutes(row, events, pid)
            line = espn.rank(row)
            position = ("GK", "DF", "MF", "MF", "MF", "FW")[line] if line is not None else "MF"
            players.append({
                "id": pid, "name": row["athlete"]["displayName"],
                "number": int(row["jersey"]) if row.get("jersey") else None,
                "position": position, "role": espn.role(row),
                "starter": bool(row.get("starter")), "minutes": minutes,
                "stats": stats, "rating": rating(position, stats, minutes),
            })
        players.sort(key=lambda p: (not p["starter"], p["number"] or 99))
        sides[side] = {"team": team["team"]["displayName"], "players": players}
    if len(sides) != 2 or any(len(s["players"]) < 11 for s in sides.values()):
        raise ValueError("incomplete player stats")
    return {"source": "ESPN", "sides": sides}


def collect(match, fetch_summary=None):
    fetch_summary = fetch_summary or (lambda fid: espn.get(espn.SUMMARY + fid))
    data = fetch_summary(match.external_id)
    header = data["header"]
    fields, _ = espn.fixture(header)
    if espn.identity(header) != match.external_id or fields["status"] != "finished":
        raise ValueError("summary mismatch")
    return parse_summary(data)


def refresh_player_stats(now=None, fetch_summary=None):
    """完赛后补抓：缺失的最近完赛优先补齐，不完整者 3 天内每 3 小时重试。

    每轮最多处理 3 场，避免突发请求；失败保留旧快照。
    """
    now = now or timezone.now()
    messages = []
    recent = Match.objects.filter(source="espn", status="finished",
                                  kickoff__lte=now - timedelta(minutes=135)
                                  ).order_by("-kickoff")[:10]
    handled = 0
    for match in recent:
        if handled >= 3:
            break
        key = f"player-stats:{match.external_id}"
        old = FeedSnapshot.objects.filter(pk=key).first()
        sides = old.data.get("sides", {}) if old else {}
        complete = len(sides) == 2 and all(
            len(s.get("players", [])) >= 11 for s in sides.values())
        if complete:
            continue
        if old and match.kickoff < now - timedelta(days=3):
            continue  # 旧场次已有（哪怕不完整）不再反复抓
        if old and old.checked_at > now - timedelta(hours=3):
            continue
        handled += 1
        try:
            value = collect(match, fetch_summary)
        except Exception as error:  # 保留旧快照，不编造数据
            messages.append(f"{key}: {type(error).__name__}")
            continue
        FeedSnapshot.objects.update_or_create(pk=key, defaults={"data": value})
        count = sum(len(s["players"]) for s in value["sides"].values())
        messages.append(f"{key}: ok {count}")
    return messages


def player_stats_for(match):
    row = FeedSnapshot.objects.filter(pk=f"player-stats:{match.external_id}").first()
    if not row:
        return {"sides": {}, "checked_at": None}
    return {**row.data, "checked_at": row.checked_at}
