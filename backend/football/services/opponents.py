"""英超现役对手阵容+FM CA 同步（云端周更，GitHub Actions feeds.refresh 调用）。

名单/号码/位置来自 ESPN 公开 JSON；属性 CA 来自 FM27 公开俱乐部页
（fm27database.wiki，与曼城 ratings 同源），只存姓名匹配的 CA 数字并标注来源，
不整库复制。匹配不到的球员 ca=None，前端中性值标注。
单队失败跳过/保留无 CA，全部失败抛错保留旧快照。无新表、无迁移、无 AI 依赖。
"""
import json
import re
import unicodedata

from football.models import FeedSnapshot
from . import espn

FM_SLUGS = {
    "Arsenal": "arsenal", "Aston Villa": "aston-villa", "Bournemouth": "bournemouth",
    "AFC Bournemouth": "bournemouth", "Brentford": "brentford", "Brighton & Hove Albion": "brighton", "Chelsea": "chelsea",
    "Coventry City": "coventry", "Crystal Palace": "crystal-palace", "Everton": "everton",
    "Fulham": "fulham", "Hull City": "hull", "Ipswich Town": "ipswich",
    "Leeds United": "leeds", "Liverpool": "liverpool", "Manchester United": "man-utd",
    "Newcastle United": "newcastle", "Nottingham Forest": "nott-m-forest",
    "Sunderland": "sunderland", "Tottenham Hotspur": "spurs",
}


def _norm(name):
    return re.sub("[^a-z]", "", unicodedata.normalize("NFKD", (name or "").lower()))


def parse_fm_ca(html):
    block = re.search(r'id="club-roster-json">(.+?)</script>', html, re.S)
    if not block:
        raise ValueError("FM roster")
    return {_norm(p["n"]): p["ca"] for p in json.loads(block[1])["p"]
            if isinstance(p.get("ca"), int) and 0 < p["ca"] <= 200}


def fetch_fm_ca(slug, fetch=None):
    if fetch is None:
        from .feeds import fetch as fetch
    return parse_fm_ca(fetch(f"https://fm27database.wiki/clubs/{slug}/"))


def attach_ca(players, ca_map):
    matched = 0
    for player in players:
        ca = ca_map.get(_norm(player["name_en"]))
        player["ca"] = ca
        matched += ca is not None
    return matched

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


def collect(get=None, fm_fetch=None):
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
            matched = 0
            slug = FM_SLUGS.get(team["name_en"])
            if slug:
                try:
                    matched = attach_ca(players, fetch_fm_ca(slug, fm_fetch))
                except Exception:
                    for player in players:
                        player.setdefault("ca", None)
            else:
                for player in players:
                    player["ca"] = None
            result.append({**team, "players": players,
                           "ca_matched": matched, "ca_total": len(players)})
        except (ValueError, KeyError, TypeError, AttributeError):
            failed.append(team["name_en"])
    if not result:
        raise ValueError("all opponent rosters failed")
    total = sum(t["ca_total"] for t in result)
    matched = sum(t["ca_matched"] for t in result)
    return {"source": "ESPN 名单 + FM27 CA（fm27database.wiki）", "league": "Premier League",
            "teams": result, "failed_teams": failed,
            "ca_coverage": {"matched": matched, "total": total,
                            "rate": round(matched / total, 3) if total else 0}}


def opponents_for():
    snap = FeedSnapshot.objects.filter(pk=KEY).first()
    if snap is None:
        return {"source": "ESPN", "teams": [], "checked_at": None,
                "note": "对手阵容尚未同步，云端同步会自动补抓"}
    return {**snap.data, "checked_at": snap.checked_at}
