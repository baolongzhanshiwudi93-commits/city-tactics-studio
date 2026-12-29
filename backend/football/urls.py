"""阶段 3 赛事与个人战术板接口。"""
from django.urls import path
from rest_framework.routers import SimpleRouter

from .account import account

from .views import BoardViewSet, InjuryViewSet, MatchViewSet, PlayerViewSet, SquadViewSet

router = SimpleRouter()
router.register("squad", SquadViewSet, basename="squad")
router.register("players", PlayerViewSet, basename="player")
router.register("injuries", InjuryViewSet, basename="injury")
router.register("matches", MatchViewSet, basename="match")
router.register("tactics-boards", BoardViewSet, basename="board")
urlpatterns = [path("account/", account), *router.urls]
