"""依据近期正式首发推算站位，沿用快照版本和个人存档机制。"""
from collections import Counter

from django.db import transaction
from django.db.models import Q
from django.utils import timezone

from football.models import FeedSnapshot, Injury, Match, Player, Squad
from .lineups import snapshot


# 按 ESPN 场次归档公开预测。号码随赛季变化，首发使用球员 ID，逐线从左至右。
PRESS = {
    "401879192": [
        {
            "publisher": "Sports Mole", "published": "2026-12-28",
            "url": "https://www.sportsmole.co.uk/football/everton/injury-news/team-news/everton-vs-man-city-injury-suspension-list-predicted-xis_611920.html",
            "formation": "4-2-3-1",
            "xi": ["167192", "299910", "265907", "234878", "362211", "238472", "373927",
                   "283672", "298008", "268641", "253989"],
        },
        {
            "publisher": "The Stats Zone", "published": "2026-12-27",
            "url": "https://www.thestatszone.com/everton-vs-man-city-preview-team-news-prediction-256598",
            "formation": "4-2-3-1",
            "xi": ["167192", "328464", "265907", "234878", "303785", "285450", "238472",
                   "283672", "298008", "268641", "273292"],
        },
    ],
}


def press_predictions(squad):
    """媒体名单只做参考，不参与本站推算或个人存档。"""
    if squad.kind != Squad.Kind.PREDICTED or squad.match.source != "espn":
        return []
    available = {e.player.external_id for e in squad.entries.all()}
    key = squad.match.external_id
    reports = {p["publisher"]: p for p in PRESS.get(key, ())}
    for row in FeedSnapshot.objects.filter(pk__startswith=f"press:{key}:"):
        reports[row.data["publisher"]] = row.data
    return [p for p in reports.values()
            if len(p["xi"]) == len(set(p["xi"])) == 11 and available.issuperset(p["xi"])]


@transaction.atomic
def predict_upcoming():
    now = timezone.now()
    recent = (Squad.objects.filter(match__source="espn", side="city", kind="official",
                                   match__status="finished", match__kickoff__lte=now)
              .select_related("formation").prefetch_related("entries__player")
              .order_by("-match__kickoff", "-revision")[:12])
    history = {}
    for squad in recent:
        starters = [e for e in squad.entries.all() if e.is_starter]
        if len(starters) == 11 and all(e.grid for e in starters):
            history.setdefault(squad.match_id, (squad, starters))
        if len(history) == 5:
            break
    if not history:
        return 0

    base, slots = next(iter(history.values()))
    roster = list(Player.objects.filter(source="espn", in_city_roster=True).order_by("pk"))
    form, roles = Counter(), Counter()
    for index, (_, starters) in enumerate(history.values()):
        for entry in starters:
            form[entry.player_id] += 5 - index
            roles[entry.player_id, entry.role] += 5 - index

    created = 0
    fixtures = Match.objects.filter(source="espn", status="scheduled", kickoff__gt=now).order_by("kickoff")[:3]
    for match in fixtures:
        day = timezone.localdate(match.kickoff)
        out = (Injury.objects.filter(doubtful=False).exclude(source="demo")
               .filter(Q(match=match) | Q(match__isnull=True))
               .filter(Q(started_on__isnull=True) | Q(started_on__lte=day))
               .filter(Q(ended_on__isnull=True) | Q(ended_on__gt=day))
               .values_list("player_id", flat=True))
        unavailable = set(out)
        pool = {p.pk: p for p in roster if p.pk not in unavailable}
        entries = []
        # 先选有同位置比赛记录的球员，替补补位时不占其他首发的名额。
        for slot in sorted(slots, key=lambda e: (e.player_id not in pool, e.grid)):
            candidates = [p for p in pool.values() if p.pk == slot.player_id or
                          roles[p.pk, slot.role] or
                          (p.position == slot.player.position and p.position != "UN")]
            if not candidates:
                break
            def score(p):
                return (2 * roles[p.pk, slot.role] + form[p.pk] + 6 * (p.pk == slot.player_id),
                        p.pk == slot.player_id, -p.pk)
            pick = max(candidates, key=score)
            pool.pop(pick.pk)
            entries.append(dict(player_id=pick.pk, number=pick.number, role=slot.role,
                                is_starter=True, grid=slot.grid, x=float(slot.x), y=float(slot.y)))
        if len(entries) != 11:
            continue
        # 预测页保留完整可选名单，伤停修订只改变推荐首发，不使已有战术草稿失效。
        entries.extend(dict(player_id=p.pk, number=p.number, role=p.position, is_starter=False)
                       for p in roster if p.pk in pool or p.pk in unavailable)
        created += snapshot(match, "city", "predicted", base.formation.code, base.manager, entries)
    return created
