"""数据仅供读取，个人战术板使用 Django 登录会话。"""
from django.db.models import Prefetch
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
        """公开成功时间和计划窗口，不公开内部报错或配置。"""
        result = {s.source: {"success": s.last_success, "due": s.next_check, "failed": bool(s.last_error)}
                  for s in SyncState.objects.filter(source__in=["espn", "feeds", "scheduler"])}
        result["ratings"] = FeedSnapshot.objects.filter(pk="ratings").values_list("checked_at", flat=True).first()
        result["instagram"] = FeedSnapshot.objects.filter(pk__startswith="ins:").order_by(
            "-checked_at").values_list("checked_at", flat=True).first()
        return Response(result)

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
        boards = TacticsBoard.objects.filter(owner=self.request.user).order_by("-updated_at", "-pk")
        squad = self.request.query_params.get("squad")
        if squad is not None:
            if not squad.isdecimal() or len(squad) > 18:
                raise serializers.ValidationError({"squad": "名单编号无效。"})
            boards = boards.filter(squad_id=int(squad))
        return boards

    def perform_create(self, serializer):
        serializer.save(owner=self.request.user)
