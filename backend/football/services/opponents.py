"""英超现役对手阵容同步：ESPN eng.1 teams + roster 公开 JSON，云端周更存 FeedSnapshot。

只保存真实姓名/号码/位置（ESPN 来源），不编造属性；前端属性用中性值并标注。
单队失败跳过该队，全部失败抛错保留旧快照。无新表、无迁移。
"""
from football.models import FeedSnapshot
from . import espn

KEY = "opponents"
POSITIONS = {"G": "GK", "D": "DF", "M": "MF", "F": "FW"}


def parse_teams(data):
    teams = []
    for sport in data.get("sports") or []:
        for league in sport.get("leagues") or []:
            for row in league.get("teams") or []:
                team = row.get("team") or {}
                tid = str(team.get("id") or "")
                name = team.get("displayName") or ""
                if tid.isdecimal() and name and tid != espn.CITY:
                    teams.append({"id": tid, "name_en": name,
                                  "short": team.get("shortDisplayName") or name,
                                  "abbr": team.get("abbreviation") or ""})
    return teams


def parse_roster(data):
    players = []
    for raw in data.get("athletes") or []:
        name = raw.get("displayName") or ""
        if not name:
            continue
        pos = raw.get("position") or {}
        abbr = pos.get("abbreviation") or ""
        players.append({
            "id": str(raw.get("id") or ""),
            "name_en": name,
            "number": int(raw["jersey"]) if str(raw.get("jersey") or "").isdecimal() else None,
            "position": POSITIONS.get(abbr[:1], abbr or "UN"),
            "position_name": pos.get("displayName") or pos.get("name") or "",
        })
    order = {"GK": 0, "DF": 1, "MF": 2, "FW": 3}
    return sorted(players, key=lambda p: (order.get(p["position"], 4), p["number"] or 99, p["name_en"]))


def collect(get=None):
    get = get or espn.get
    teams = parse_teams(get("eng.1/teams?limit=100"))
    if len(teams) < 10:
        raise ValueError("opponent teams incomplete")
    result, failed = [], []
    for team in teams:
        try:
            players = parse_roster(get(f"eng.1/teams/{team['id']}/roster"))
            if len(players) < 11:
                raise ValueError("roster incomplete")
            result.append({**team, "players": players})
        except (ValueError, KeyError, TypeError, AttributeError):
            failed.append(team["name_en"])
    if not result:
        raise ValueError("all opponent rosters failed")
    return {"source": "ESPN", "league": "Premier League", "teams": result, "failed_teams": failed}


def opponents_for():
    snap = FeedSnapshot.objects.filter(pk=KEY).first()
    if snap is None:
        return {"source": "ESPN", "teams": [], "checked_at": None,
                "note": "对手阵容尚未同步，云端同步会自动补抓"}
    return {**snap.data, "checked_at": snap.checked_at}
