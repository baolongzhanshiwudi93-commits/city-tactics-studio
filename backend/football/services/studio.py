"""只读取静态站的独立数据文件，不写回或发布网页。"""
import json
from datetime import datetime

from django.conf import settings
from django.utils.timezone import is_naive

from football.models import Match, Squad
from .lineups import digest, layout, player_record, snapshot


def read_files():
    root = settings.STUDIO_DATA_DIR
    results = json.loads((root / "results.json").read_text(encoding="utf-8-sig"))
    forecast = json.loads((root / "forecast.json").read_text(encoding="utf-8-sig"))
    if not isinstance(results, list) or not isinstance(forecast, dict):
        raise ValueError("invalid studio data")
    return results, forecast


def position(role):
    if "门将" in role:
        return "GK"
    if "前卫" in role or "腰" in role or "中场" in role:
        return "MF"
    return "DF" if "卫" in role else "FW"


def lineup(data, match, side, kind):
    code = data["formation" if side == "city" else "opponentFormation"]
    grids = {}
    rows = data[side]
    if len(rows) != 11:
        raise ValueError("incomplete XI")
    # 旧站每条线可能由右向左列出，按实际横坐标分配列号。
    for grid in layout(code):
        grids.setdefault(grid.split(":")[0], []).append(grid)
    assignments = {}
    for line in grids.values():
        start = len(assignments)
        order = sorted(range(start, start + len(line)), key=lambda i: rows[i][3])
        assignments.update(zip(order, line))
    team = "city" if side == "city" else data["opponentName"]
    entries = []
    for i, row in enumerate([*rows, *data["bench"][side]]):
        name, number, role = row[:3]
        if not isinstance(number, int) or number <= 0 or not role or not name.strip():
            raise ValueError("invalid player")
        player = player_record("studio", digest([team, name.strip()]), name_zh=name.strip(),
                               position=position(role), number=number)
        entry = dict(player_id=player.pk, number=number, role=role, is_starter=i < 11)
        if i < 11:
            entry.update(grid=assignments[i], x=row[3], y=row[4])
        entries.append(entry)
    manager = data.get("manager", "") if side == "city" else ""
    return snapshot(match, side, kind, code, manager, entries)


def sync_files(results, forecast):
    """旧站比分为主客顺序，转为曼城在前。相同比赛的预测不覆盖赛果。"""
    created = 0
    for data in [*sorted(results, key=lambda m: m["kickoff"]), forecast]:
        predicted = data is forecast
        kickoff = datetime.fromisoformat(data["kickoff"])
        if is_naive(kickoff) or type(data["home"]) is not bool:
            raise ValueError("fixture")
        fixture_id = digest([kickoff.timestamp(), data["opponentName"], data["home"]])
        if predicted and Match.objects.filter(source="studio", external_id=fixture_id,
                                              status=Match.Status.FINISHED).exists():
            continue
        score = [None, None] if predicted else data["result"]
        city, opponent = score if data["home"] else reversed(score)
        match, _ = Match.objects.update_or_create(
            source="studio", external_id=fixture_id,
            defaults=dict(kickoff=kickoff, is_home=data["home"], venue=data["venue"],
                          competition=data["competition"], opponent_zh=data["opponentName"],
                          source_url=data["matchUrl"], city_score=city, opponent_score=opponent,
                          status=Match.Status.SCHEDULED if predicted else Match.Status.FINISHED),
        )
        kind = Squad.Kind.PREDICTED if predicted else Squad.Kind.OFFICIAL
        for side in Squad.Side.values:
            created += lineup(data, match, side, kind)
    return created
