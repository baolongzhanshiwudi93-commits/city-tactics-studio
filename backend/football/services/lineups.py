"""来源共用的首发校验、站位转换及快照写入。"""
import hashlib
import json
import re

from django.db import transaction

from football.models import Formation, Player, Squad, SquadPlayer, validate_slots


def digest(value):
    payload = json.dumps(value, sort_keys=True, separators=(",", ":"), allow_nan=False)
    return hashlib.sha256(payload.encode()).hexdigest()


def layout(code):
    """API grid 从门将向前排列，列号从左到右递增。"""
    if not isinstance(code, str) or not re.fullmatch(r"[1-5](?:-[1-5]){1,5}", code):
        raise ValueError("formation")
    rows = [1, *map(int, code.split("-"))]
    if sum(rows) != 11:
        raise ValueError("formation")
    slots = {}
    for row, count in enumerate(rows, 1):
        y = 92 if row == 1 else round(77 - (row - 2) * 60 / (len(rows) - 2), 2)
        for col in range(1, count + 1):
            x = round(50 + (col - (count + 1) / 2) * min(26, 76 / max(1, count - 1)), 2)
            slots[f"{row}:{col}"] = {"x": x, "y": y}
    return slots


def player_record(source, external_id, **values):
    """仅写入来源确实提供的字段，保留人工补充的中文名与头像。"""
    if not external_id or not (values.get("name_zh") or values.get("name_en")):
        raise ValueError("player")
    fields = {k: v for k, v in values.items() if v is not None and v != ""}
    player, _ = Player.objects.update_or_create(
        source=source, external_id=str(external_id), defaults=fields,
    )
    return player


@transaction.atomic
def snapshot(match, side, kind, code, manager, entries):
    """同一场次锁定后比对内容，只有站位或人员变动才新增版本。"""
    expected = layout(code)
    starters = [e for e in entries if e["is_starter"]]
    if len(starters) != 11 or {e["grid"] for e in starters} != set(expected):
        raise ValueError("incomplete grid")
    if len({e["player_id"] for e in entries}) != len(entries):
        raise ValueError("duplicate player")
    slots = [{key: e[key] for key in ("role", "grid", "x", "y")} for e in starters]
    validate_slots(slots)
    formation, _ = Formation.objects.get_or_create(code=code, defaults={"slots": slots})
    key = digest([code, manager, sorted(entries, key=lambda e: e["player_id"])])
    type(match).objects.select_for_update().get(pk=match.pk)
    revisions = match.squads.filter(side=side, kind=kind)
    last = revisions.order_by("-revision").first()
    if last and last.fingerprint == key:
        return 0
    squad = Squad.objects.create(
        match=match, side=side, kind=kind, manager=manager, formation=formation,
        revision=last.revision + 1 if last else 1, fingerprint=key, source_url=match.source_url,
    )
    SquadPlayer.objects.bulk_create([SquadPlayer(squad=squad, **e) for e in entries])
    return 1
