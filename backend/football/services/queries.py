"""战术板读取规则：正式阵容与预测分开，跳过示例和过期记录。"""
from django.db.models import Case, IntegerField, Prefetch, Q, When
from django.utils import timezone

from football.models import Injury, Match, Player, Squad, SquadPlayer


def current_squad(kind):
    """正式阵容按开球时间倒序，预测只取尚未开赛的最近一场。"""
    entries = SquadPlayer.objects.select_related("player").order_by("-is_starter", "grid", "number", "pk")
    squads = (
        Squad.objects.filter(side=Squad.Side.CITY, kind=kind)
        .exclude(match__source="demo")
        .select_related("formation", "match")
        .prefetch_related(Prefetch("entries", queryset=entries))
    )
    if kind == Squad.Kind.PREDICTED:
        squads = squads.filter(match__status=Match.Status.SCHEDULED, match__kickoff__gt=timezone.now())
        order = "match__kickoff"
    else:
        squads = squads.filter(match__status__in=[Match.Status.SCHEDULED, Match.Status.LIVE, Match.Status.FINISHED])
        order = "-match__kickoff"
    priority = Case(When(match__source="espn", then=0), When(match__source="api-football", then=1),
                    default=2, output_field=IntegerField())
    return squads.order_by(order, priority, "-revision", "-captured_at", "-pk").first()


def city_players():
    """同一时间只展示一份完整名单，避免按相似姓名错误合并。"""
    players = Player.objects.filter(in_city_roster=True)
    source = "espn" if players.filter(source="espn").exists() else "api-football"
    return players.filter(source=source).order_by("number", "pk")


def current_injuries():
    """不把预计复出日当作已复出，单场缺阵在比赛结束后失效。"""
    today = timezone.localdate()
    return (
        Injury.objects.select_related("player")
        .filter(player__in=city_players())
        .exclude(source="demo")
        .filter(Q(started_on__isnull=True) | Q(started_on__lte=today))
        .filter(Q(ended_on__isnull=True) | Q(ended_on__gt=today))
        .filter(Q(match__isnull=True) | Q(match__status=Match.Status.LIVE)
                | Q(match__status=Match.Status.SCHEDULED, match__kickoff__gte=timezone.now()))
        .order_by("-updated_at", "-pk")
    )
