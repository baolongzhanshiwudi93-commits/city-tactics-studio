"""API-Football v3：先读取远端数据，再在本地事务中应用。"""
import json
from datetime import datetime, timedelta
from http.client import HTTPSConnection
from urllib.parse import urlencode

from django.conf import settings
from django.utils.timezone import is_naive

from football.models import Injury, Match, Player, Squad
from .lineups import layout, player_record, snapshot

SOURCE = "api-football"
POSITIONS = {"Goalkeeper": "GK", "Defender": "DF", "Midfielder": "MF", "Attacker": "FW",
             "G": "GK", "D": "DF", "M": "MF", "F": "FW"}
STATUS = {
    **dict.fromkeys(["NS", "TBD"], Match.Status.SCHEDULED),
    **dict.fromkeys(["1H", "HT", "2H", "ET", "BT", "P", "LIVE", "INT", "SUSP"], Match.Status.LIVE),
    **dict.fromkeys(["FT", "AET", "PEN", "AWD", "WO"], Match.Status.FINISHED),
    "PST": Match.Status.POSTPONED, "CANC": Match.Status.CANCELLED, "ABD": Match.Status.CANCELLED,
}


def get(path, **params):
    """固定 HTTPS 主机，不跟随重定向，不在异常或日志中打印认证头。"""
    if not settings.API_FOOTBALL_KEY:
        raise ValueError("missing API_FOOTBALL_KEY")
    conn = HTTPSConnection("v3.football.api-sports.io", timeout=10)
    try:
        conn.request("GET", f"/{path}?{urlencode(params)}",
                     headers={"x-apisports-key": settings.API_FOOTBALL_KEY})
        response = conn.getresponse()
        if response.status != 200:
            raise ValueError(f"HTTP {response.status}")
        body = json.loads(response.read(4_000_000))
    finally:
        conn.close()
    if (body["errors"] or not isinstance(body["response"], list)
            or body["paging"]["total"] > 1 or len(body["response"]) != body["results"]):
        raise ValueError("API error or incomplete response")
    return body["response"]


def fetch(now):
    """抓取最近、下一场，补查已开赛但尚未完赛的比赛。"""
    team = settings.API_FOOTBALL_TEAM_ID
    roster, = get("players/squads", team=team)
    if roster["team"]["id"] != team or len(roster["players"]) < 11:
        raise ValueError("invalid roster")
    fixtures = get("fixtures", team=team, last=1) + get("fixtures", team=team, next=1)
    recent = Match.objects.filter(
        source=SOURCE, kickoff__range=(now - timedelta(hours=8), now),
        status__in=[Match.Status.SCHEDULED, Match.Status.LIVE],
    ).order_by("-kickoff").first()
    if recent and not any(str(m["fixture"]["id"]) == recent.external_id for m in fixtures):
        fixtures.extend(get("fixtures", id=recent.external_id))
    if not fixtures:
        raise ValueError("no fixtures")
    matches = {}
    for item in fixtures:
        fixture = item["fixture"]
        fid = fixture["id"]
        kickoff = datetime.fromisoformat(fixture["date"])
        if is_naive(kickoff):
            raise ValueError("kickoff timezone")
        status = STATUS[fixture["status"]["short"]]
        relevant = status not in [Match.Status.POSTPONED, Match.Status.CANCELLED]
        lineups = []
        if relevant and kickoff <= now + timedelta(hours=1):
            lineups = get("fixtures/lineups", fixture=fid)
        injuries = None
        if relevant and status == Match.Status.SCHEDULED:
            injuries = get("injuries", fixture=fid)
        matches[fid] = (item, kickoff, status, lineups, injuries)
    return roster["players"], matches


def api_player(raw, position):
    pid = raw["id"]
    if type(pid) is not int or pid <= 0 or not raw["name"].strip():
        raise ValueError("invalid player identity")
    return player_record(
        SOURCE, pid, name_en=raw["name"].strip(), position=POSITIONS[position],
        number=raw.get("number"), photo_url=raw.get("photo") or f"https://media.api-sports.io/football/players/{pid}.png",
        nationality=raw.get("nationality"),
    )


def save_lineup(match, side, raw, roster):
    """首发按 grid 定位，替补永远不带坐标；未发布阵容不生成空快照。"""
    if not raw["startXI"] and not raw.get("formation"):
        return 0
    slots = layout(raw["formation"])
    entries = []
    for starter, rows in [(True, raw["startXI"]), (False, raw["substitutes"])]:
        for row in rows:
            p = row["player"]
            player = roster.get(p["id"]) or api_player(p, p["pos"])
            entry = dict(player_id=player.pk, number=p["number"], role=POSITIONS[p["pos"]],
                         is_starter=starter)
            if starter:
                entry.update(grid=p["grid"], **slots[p["grid"]])
            entries.append(entry)
    manager = (raw.get("coach") or {}).get("name") or ""
    return snapshot(match, side, Squad.Kind.OFFICIAL, raw["formation"], manager, entries)


def save_absences(match, rows, roster):
    """按比赛记录缺阵，不把赛程日期当作受伤日。空响应不清空已有伤停。"""
    if not rows:
        return
    affected = []
    for row in rows:
        if row["team"]["id"] != settings.API_FOOTBALL_TEAM_ID:
            continue
        item = row["player"]
        player = roster.get(item["id"]) or Player.objects.get(source=SOURCE, external_id=str(item["id"]))
        reason = item["reason"] or ""
        kind = Injury.Kind.INJURY
        if any(word in reason.lower() for word in ["card", "suspension", "suspended"]):
            kind = Injury.Kind.SUSPENSION
        elif "illness" in reason.lower():
            kind = Injury.Kind.ILLNESS
        Injury.objects.update_or_create(
            source=SOURCE, player=player, external_id=match.external_id,
            defaults=dict(match=match, reason_en=reason, kind=kind, doubtful=item["type"] == "Questionable"),
        )
        affected.append(player.pk)
    if affected:
        match.absences.filter(source=SOURCE).exclude(player_id__in=affected).delete()


def apply(roster_data, matches):
    """快照记录当场号码，当前一队名单独立维护。"""
    team = settings.API_FOOTBALL_TEAM_ID
    roster = {p["id"]: api_player(p, p["position"]) for p in roster_data}
    if len(roster) != len(roster_data) or len(roster) < 11:
        raise ValueError("incomplete roster")
    current = Player.objects.filter(source=SOURCE)
    ids = [p.pk for p in roster.values()]
    current.filter(pk__in=ids).update(in_city_roster=True)
    current.exclude(pk__in=ids).update(in_city_roster=False)
    created = 0
    for fid, (item, kickoff, status, lineups, injuries) in matches.items():
        teams = item["teams"]
        home = teams["home"]["id"] == team
        if not home and teams["away"]["id"] != team:
            raise ValueError("incorrect team")
        ours, other = ("home", "away") if home else ("away", "home")
        opponent = teams[other]
        league = item["league"]["name"]
        match, _ = Match.objects.update_or_create(
            source=SOURCE, external_id=str(fid),
            defaults=dict(kickoff=kickoff, status=status, opponent_en=opponent["name"],
                          competition=league, competition_en=league, is_home=home,
                          venue=item["fixture"]["venue"]["name"] or "",
                          city_score=item["goals"][ours], opponent_score=item["goals"][other]),
        )
        for raw in lineups:
            side = {teams[ours]["id"]: Squad.Side.CITY, opponent["id"]: Squad.Side.OPPONENT}[raw["team"]["id"]]
            created += save_lineup(match, side, raw, roster)
        save_absences(match, injuries, roster)
    return created
