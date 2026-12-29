"""曼城每日同步：赛程、一队名单、最近完赛详情。"""
import json
import logging
import re
from datetime import datetime, timedelta
from http.client import HTTPSConnection, HTTPException

from django.utils.timezone import is_naive

from football.models import Match, Player, Squad
from .lineups import layout, player_record, snapshot

SOURCE = "espn"
CITY = "382"
HOST = "site.api.espn.com"
ROOT = "/apis/site/v2/sports/soccer/"
SUMMARY = "all/summary?event="
POSITIONS = {"G": "GK", "D": "DF", "M": "MF", "F": "FW"}


def get(path):
    """固定主机、限制等待时间及响应大小，不需要账号或密钥。"""
    connection = HTTPSConnection(HOST, timeout=12)
    try:
        connection.request("GET", ROOT + path, headers={"Accept": "application/json"})
        response = connection.getresponse()
        if response.status != 200:
            raise ValueError(f"HTTP {response.status}")
        raw = response.read(6_000_001)
        if len(raw) > 6_000_000:
            raise ValueError("response too large")
        data = json.loads(raw)
        if not isinstance(data, dict) or data.get("error"):
            raise ValueError("invalid ESPN response")
        return data
    finally:
        connection.close()


def identity(row):
    value = str(row["id"])
    if not value.isdecimal():
        raise ValueError("invalid ESPN id")
    return value


def score(team):
    value = team.get("score")
    if isinstance(value, dict):
        value = value.get("value")
    if value is None:
        return None
    number = int(value)
    if number < 0 or number != float(value):
        raise ValueError("invalid score")
    return number


def fixture(event):
    """始终按曼城、对手的顺序保存比分，未开赛不填零。"""
    competition = event["competitions"][0]
    teams = {row["homeAway"]: row for row in competition["competitors"]}
    home = identity(teams["home"]) == CITY
    city, other = (teams["home"], teams["away"]) if home else (teams["away"], teams["home"])
    if identity(city) != CITY or identity(other) == CITY:
        raise ValueError("unexpected fixture")
    kickoff = datetime.fromisoformat(event.get("date") or competition["date"])
    if is_naive(kickoff):
        raise ValueError("missing time zone")
    state = competition["status"]["type"]
    if "POSTPONED" in state["name"]:
        status = Match.Status.POSTPONED
    elif "CANCEL" in state["name"] or "ABANDON" in state["name"]:
        status = Match.Status.CANCELLED
    else:
        status = {"pre": Match.Status.SCHEDULED, "in": Match.Status.LIVE,
                  "post": Match.Status.FINISHED}[state["state"]]
    scores = (score(city), score(other)) if status in ("live", "finished") else (None, None)
    if None in scores and (status == "finished" or scores != (None, None)):
        raise ValueError("incomplete score")
    league = event["league"]["name"]
    fields = dict(kickoff=kickoff, status=status, is_home=home, competition=league,
                  competition_en=league, opponent_en=other["team"]["displayName"],
                  city_score=scores[0], opponent_score=scores[1])
    if venue := (competition.get("venue") or {}).get("fullName"):
        fields["venue"] = venue
    return fields, identity(other)


def fetch(now):
    """常规只读三个列表，补齐最近十场的缺口并核对临近开球的首发。"""
    roster = get(f"eng.1/teams/{CITY}/roster")
    if identity(roster["team"]) != CITY or len(roster["athletes"]) < 11:
        raise ValueError("invalid City roster")
    fixtures, leagues = {}, {}
    for flag in ("true", "false"):
        path = f"all/teams/{CITY}/schedule?fixture={flag}"
        for event in get(path)["events"]:
            fixtures[identity(event)] = (*fixture(event), path)
            leagues[identity(event)] = event["league"].get("slug", "")
    if not fixtures:
        raise ValueError("empty schedule")
    finished = sorted((fields["kickoff"], fid) for fid, (fields, _, _) in fixtures.items()
                      if fields["status"] == Match.Status.FINISHED)
    previous = Match.objects.filter(source=SOURCE, data_fetched_at__isnull=False).values_list(
        "external_id", "city_score", "opponent_score")
    known = {fid: (ours, theirs) for fid, ours, theirs in previous}
    details = {}
    # 只补最近十场的缺口。首发可能先于比分公布，赛前记录不能算作完赛详情。
    pending = sorted((f["kickoff"], fid) for fid, (f, _, _) in fixtures.items()
                     if f["status"] in ("scheduled", "live")
                     and now - timedelta(hours=4) < f["kickoff"] <= now + timedelta(minutes=75))
    for kickoff, fid in [*pending, *reversed(finished[-10:])]:
        fields, rival, _ = fixtures[fid]
        if known.get(fid) == (fields["city_score"], fields["opponent_score"]):
            continue
        paths = [SUMMARY + fid]
        if re.fullmatch(r"[a-z0-9_.]+", leagues[fid]):
            paths.append(f"{leagues[fid]}/summary?event={fid}")
        for target in paths:
            try:
                data = get(target)
                header = data["header"]
                summary, opponent = fixture(header)
                if (identity(header) != fid or opponent != rival or
                        any(summary[k] != fields[k] for k in ("status", "is_home", "city_score", "opponent_score"))):
                    continue
                if not data.get("rosters") and not data.get("keyEvents"):
                    continue
                details[fid] = data
                break
            except (OSError, HTTPException, ValueError, TypeError, KeyError, IndexError):
                continue
        if fid not in details:
            logging.warning("ESPN %s 详情未就绪，保留原记录", fid)
    return roster["athletes"], fixtures, details, now


def events(rows):
    """保留原始事件类型、补时时钟、参与者顺序及可选射门坐标。"""
    result = {}
    for row in rows:
        eid = identity(row)
        event = {"id": eid, "type": row["type"]["type"],
                 "participants": [{"id": identity(p["athlete"]), "name": p["athlete"]["displayName"]}
                                  for p in row.get("participants") or [] if p.get("athlete")]}
        if row.get("team"):
            event["team_id"] = identity(row["team"])
        clock = row.get("clock") or {}
        if clock.get("displayValue"):
            event["minute"] = clock["displayValue"]
        if clock.get("value") is not None:
            event["seconds"] = clock["value"]
        for key in ("scoringPlay", "shootout", "fieldPositionX", "fieldPositionY",
                    "fieldPosition2X", "fieldPosition2Y", "goalPositionY"):
            if row.get(key) is not None:
                event[key] = row[key]
        result[eid] = event
    return list(result.values())


def role(row):
    return (row.get("position") or {}).get("abbreviation") or "SUB"


def rank(row):
    """纵向分线后再按左右排序；formationPlace 并非行列编号。"""
    base = role(row).split("-")[0]
    groups = (("G", "GK"), ("CD", "CB", "LB", "RB", "D", "SW"),
              ("LWB", "RWB", "DM"), ("CM", "LM", "RM", "M"),
              ("AM", "SS"), ("LW", "RW", "LF", "RF", "F", "CF", "ST"))
    return next((i for i, group in enumerate(groups) if base in group), None)


def lateral(row):
    value = role(row)
    if value.startswith("L"):
        return -2
    if value.startswith("R"):
        return 2
    return -1 if value.endswith("-L") else 1 if value.endswith("-R") else 0


def save_lineup(match, side, team, players):
    """只有明确的完整首发才生成站位；无法确定角色时保留已有版本。"""
    code = team.get("formation")
    rows = team.get("roster") or []
    starters = [r for r in rows if r.get("starter")]
    if not code or len(starters) != 11 or any(rank(r) is None for r in starters):
        return 0
    if sum(rank(r) == 0 for r in starters) != 1:
        return 0
    slots = layout(code)
    starters.sort(key=lambda r: (rank(r), identity(r["athlete"])))
    ordered = []
    for size in [1, *map(int, code.split("-"))]:
        line = starters[len(ordered):len(ordered) + size]
        ordered.extend(sorted(line, key=lateral))
    assignments = list(zip(slots, ordered))
    assignments.extend((None, r) for r in rows if not r.get("starter"))
    entries = []
    for grid, row in assignments:
        athlete = row["athlete"]
        pid = identity(athlete)
        player = players.get(pid)
        if not player:
            position = ("GK", "DF", "MF", "MF", "MF", "FW")[rank(row)] if grid else None
            player = player_record(SOURCE, pid, name_en=athlete["displayName"], position=position)
            players[pid] = player
        entry = dict(player_id=player.pk, number=int(row["jersey"]) if row.get("jersey") else None,
                     role=role(row), is_starter=bool(grid))
        if grid:
            entry.update(grid=grid, **slots[grid])
        entries.append(entry)
    return snapshot(match, side, Squad.Kind.OFFICIAL, code, "", entries)


def apply(athletes, fixtures, details, now):
    """名单独立于历史出场记录；调用方负责整批事务。"""
    players = {}
    for raw in athletes:
        pid = identity(raw)
        players[pid] = player_record(
            SOURCE, pid, name_en=raw["displayName"], position=POSITIONS[role(raw)],
            number=raw.get("jersey") or None, nationality=raw.get("citizenship"),
            photo_url=(raw.get("headshot") or {}).get("href"), in_city_roster=True)
    if len(players) < 11 or len(players) != len(athletes):
        raise ValueError("incomplete roster")
    Player.objects.filter(source=SOURCE, in_city_roster=True).exclude(
        external_id__in=list(players)).update(in_city_roster=False)
    created = 0
    for fid, (fields, rival, path) in fixtures.items():
        data = details.get(fid)
        if data:
            path = SUMMARY + fid
        url = f"https://{HOST}{ROOT}{path}"
        match, new = Match.objects.get_or_create(source=SOURCE, external_id=fid,
                                                 defaults={**fields, "source_url": url})
        if not new and match.status == "finished" and fields["status"] in ("scheduled", "live"):
            continue
        if not new and not data and all(getattr(match, k) == v for k, v in fields.items()):
            continue
        if (match.city_score, match.opponent_score) != (fields["city_score"], fields["opponent_score"]):
            match.data_fetched_at = None
        for key, value in fields.items():
            setattr(match, key, value)
        if data:
            match.source_url = url
            timeline = events(data.get("keyEvents") or [])
            if timeline:
                match.events = timeline
            stats = {identity(t["team"]): {v["name"]: v["displayValue"] for v in t["statistics"]}
                     for t in (data.get("boxscore") or {}).get("teams", []) if t.get("statistics")}
            if stats:
                match.statistics = stats
            sides = {CITY: Squad.Side.CITY, rival: Squad.Side.OPPONENT}
            for team in data.get("rosters") or []:
                created += save_lineup(match, sides[identity(team["team"])], team, players)
            if (fields["status"] == "finished" and timeline
                    and sum(bool(e.get("scoringPlay")) and not e.get("shootout") for e in timeline)
                    >= fields["city_score"] + fields["opponent_score"]
                    and match.squads.filter(kind="official").values("side").distinct().count() == 2):
                match.data_fetched_at = now
        match.save()
    return created
