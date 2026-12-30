"""数据仅供读取，个人战术板使用 Django 登录会话。"""
import re
from datetime import timedelta

from django.db.models import Prefetch
from django.utils import timezone
from django.utils.decorators import method_decorator
from django.views.decorators.cache import never_cache
from rest_framework import filters, mixins, serializers, viewsets
from rest_framework.authentication import SessionAuthentication
from rest_framework.decorators import action
from rest_framework.exceptions import NotFound
from rest_framework.pagination import PageNumberPagination
from rest_framework.permissions import AllowAny, IsAuthenticated
from rest_framework.response import Response

from .models import FeedSnapshot, Match, Player, Squad, SyncState, TacticsBoard
from .serializers import BoardSerializer, InjurySerializer, PlayerSerializer, ReplayMatchSerializer, SquadSerializer
from .services.queries import city_players, current_injuries, current_squad
from .services.predictions import press_predictions
from .services.media import media_for
from .services.player_stats import player_stats_for
from .services.opponents import opponents_for


class ListPagination(PageNumberPagination):
    page_size = 30
    page_size_query_param = "page_size"
    max_page_size = 100


class PublicViewSet(viewsets.GenericViewSet):
    authentication_classes = []
    permission_classes = [AllowAny]
    pagination_class = ListPagination


class SquadViewSet(PublicViewSet):
    serializer_class = SquadSerializer
    pagination_class = None

    @action(detail=False, methods=["get"])
    def updates(self, request):
        """公开成功时间、计划窗口与逾期状态；报错只给类别，不公开内部细节或配置。"""
        now = timezone.now()
        states = {s.source: s for s in SyncState.objects.filter(
            source__in=["espn", "feeds", "scheduler", "instagram"])}

        def category(raw):
            if not raw:
                return None
            known = {"press": "press", "ratings": "ratings", "opponents": "opponents", "media": "media",
                         "player-stats": "player-stats", "ins": "instagram"}
            parts = []
            for token in raw.split(","):
                token = token.strip()
                if re.fullmatch(r"[A-Za-z]+(Error|Exception|Timeout)", token) or token == "unauthorized":
                    parts.append(token)
                elif token.split(":")[0] in known:
                    parts.append(known[token.split(":")[0]])
                elif token in known:
                    parts.append(token)
                else:
                    parts.append("source-failure")
            return ", ".join(dict.fromkeys(parts))

        def run_info(state, due=None):
            due = due if due is not None else (state.next_check if state else None)
            overdue_minutes = max(0, int((now - due).total_seconds() // 60)) if due else 0
            return {"success": state.last_success if state else None, "due": due,
                    "failed": bool(state and state.last_error),
                    "error_category": category(state.last_error) if state else None,
                    # overdue 指已逾期超过 75 分钟；overdue_minutes 给出实际逾期分钟数。
                    "overdue": overdue_minutes > 75, "overdue_minutes": overdue_minutes}

        espn, feeds = states.get("espn"), states.get("feeds")
        scheduler_due = min((d for d in (espn.next_check if espn else None,
                                         feeds.next_check if feeds else None) if d), default=None)
        result = {"espn": run_info(espn), "feeds": run_info(feeds),
                  "scheduler": run_info(states.get("scheduler"), due=scheduler_due)}
        ratings_at = FeedSnapshot.objects.filter(pk="ratings").values_list("checked_at", flat=True).first()
        ratings_due = ratings_at + timedelta(days=7) if ratings_at else None
        ratings_overdue = max(0, int((now - ratings_due).total_seconds() // 60)) if ratings_due else 0
        result["ratings"] = {
            "success": ratings_at, "checked_at": ratings_at, "due": ratings_due,
            "failed": bool(feeds and "ratings" in [t.strip() for t in feeds.last_error.split(",")]),
            "error_category": "ratings" if feeds and "ratings" in feeds.last_error else None,
            "overdue": ratings_overdue > 75, "overdue_minutes": ratings_overdue}
        opp_at = FeedSnapshot.objects.filter(pk="opponents").values_list("checked_at", flat=True).first()
        opp_due = opp_at + timedelta(days=7) if opp_at else None
        opp_overdue = max(0, int((now - opp_due).total_seconds() // 60)) if opp_due else 0
        result["opponents"] = {
            "success": opp_at, "checked_at": opp_at, "due": opp_due,
            "failed": bool(feeds and "opponents" in [t.strip() for t in feeds.last_error.split(",")]),
            "error_category": "opponents" if feeds and "opponents" in feeds.last_error else None,
            "overdue": opp_overdue > 75, "overdue_minutes": opp_overdue}
        instagram_at = FeedSnapshot.objects.filter(pk__startswith="ins:").order_by(
            "-checked_at").values_list("checked_at", flat=True).first()
        instagram_state = states.get("instagram")
        # authorized 只回布尔/未知，不回任何 env 值；无记录时为 null 表示尚未确认。
        result["instagram"] = {
            "success": instagram_at, "checked_at": instagram_at, "due": None,
            "authorized": None if instagram_state is None else instagram_state.last_error != "unauthorized",
            "failed": bool(instagram_state and instagram_state.last_error
                           and instagram_state.last_error != "unauthorized"),
            "error_category": category(instagram_state.last_error) if instagram_state else None,
            "overdue": False, "overdue_minutes": 0}
        response = Response(result)
        # 状态真值与云端到期预检都不能读到缓存的旧窗口。
        response["Cache-Control"] = "no-store"
        return response

    @action(detail=False, methods=["get"])
    def opponents(self, request):
        """英超现役对手真实阵容（ESPN 云端周更快照），供模拟选对手。"""
        return Response(opponents_for())

    @action(detail=False, methods=["get"])
    def current(self, request):
        kind = request.query_params.get("kind", Squad.Kind.OFFICIAL)
        if kind not in Squad.Kind.values:
            raise serializers.ValidationError({"kind": "仅支持 official 或 predicted。"})
        squad = current_squad(kind)
        if squad is None:
            raise NotFound("暂无对应的曼城阵容。")
        sync = SyncState.objects.filter(pk=squad.match.source).first()
        return Response({
            **self.get_serializer(squad).data,
            "official": official_sides(squad.match) if kind == "predicted" else {},
            "press_predictions": press_predictions(squad),
            "last_success": sync.last_success if sync else None,
            "sync_failed": bool(sync and sync.last_error),
        })


class PlayerViewSet(mixins.ListModelMixin, PublicViewSet):
    serializer_class = PlayerSerializer
    filter_backends = [filters.SearchFilter]
    search_fields = ["name_zh", "name_en"]

    @action(detail=False, methods=["get"])
    def profiles(self, request):
        rows = FeedSnapshot.objects.filter(pk="ratings") | FeedSnapshot.objects.filter(pk__startswith="ins:")
        return Response({r.key: {"data": r.data, "checked_at": r.checked_at} for r in rows})

    def get_queryset(self):
        position = self.request.query_params.get("position")
        if position and position not in Player.Position.values:
            raise serializers.ValidationError({"position": "请选择 GK、DF、MF、FW 或 UN。"})
        players = city_players()
        return players.filter(position=position) if position else players


class InjuryViewSet(mixins.ListModelMixin, PublicViewSet):
    serializer_class = InjurySerializer

    def get_queryset(self):
        return current_injuries()

    def get_paginated_response(self, data):
        response = super().get_paginated_response(data)
        # 当前来源无法证明伤停名单完整，包括零记录时。
        response.data["coverage_confirmed"] = False
        return response


def official_sides(match):
    """只提供本场双方最新版本，不用其他比赛的替补凑数。"""
    sides = {}
    for squad in getattr(match, "lineups", match.squads.filter(kind="official").select_related("formation", "match")
                         .prefetch_related("entries__player").order_by("-revision")):
        if squad.side not in sides:
            sides[squad.side] = SquadSerializer(squad).data
    return sides


class MatchViewSet(mixins.ListModelMixin, mixins.RetrieveModelMixin, PublicViewSet):
    """与当前名单使用同一来源，避免把旧站同场记录重复显示。"""
    serializer_class = ReplayMatchSerializer

    def list(self, request, *args, **kwargs):
        if request.query_params.get("lineups") != "1":
            return super().list(request, *args, **kwargs)
        self.paginator.max_page_size = 10
        sides = Squad.objects.filter(kind="official").select_related("formation", "match").prefetch_related(
            "entries__player").order_by("-revision")
        page = self.paginate_queryset(self.get_queryset().prefetch_related(
            Prefetch("squads", queryset=sides, to_attr="lineups")))
        return self.get_paginated_response([
            {**self.get_serializer(match).data, "official": official_sides(match),
             "media": media_for(match), "player_stats": player_stats_for(match)} for match in page])

    def retrieve(self, request, *args, **kwargs):
        match = self.get_object()
        return Response({**self.get_serializer(match).data, "official": official_sides(match), "media": media_for(match), "player_stats": player_stats_for(match)})

    def get_queryset(self):
        matches = Match.objects.filter(source="espn").order_by("-kickoff", "-pk")
        status = self.request.query_params.get("status")
        if status:
            if status not in Match.Status.values:
                raise serializers.ValidationError({"status": "无效的比赛状态。"})
            matches = matches.filter(status=status)
        return matches


@method_decorator(never_cache, name="dispatch")
class BoardViewSet(mixins.ListModelMixin, mixins.RetrieveModelMixin, mixins.CreateModelMixin, mixins.DestroyModelMixin,
                   viewsets.GenericViewSet):
    authentication_classes = [SessionAuthentication]
    permission_classes = [IsAuthenticated]
    serializer_class = BoardSerializer
    pagination_class = ListPagination

    def get_queryset(self):
        version = self.request.query_params.get("schema_version", "1")
        if version not in ("1", "2"):
            raise serializers.ValidationError({"schema_version": "不支持的战术版本。"})
        boards = TacticsBoard.objects.filter(owner=self.request.user, schema_version=int(version)).order_by("-updated_at", "-pk")
        squad = self.request.query_params.get("squad")
        if squad is not None:
            if not squad.isdecimal() or len(squad) > 18:
                raise serializers.ValidationError({"squad": "名单编号无效。"})
            boards = boards.filter(squad_id=int(squad))
        return boards

    def perform_create(self, serializer):
        serializer.save(owner=self.request.user)
