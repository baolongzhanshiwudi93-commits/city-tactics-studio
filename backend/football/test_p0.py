"""P0 基础稳定与可信度：同步韧性、状态真值、名单隔离回归测试。"""
import importlib.util
import os
from datetime import datetime, timedelta
from pathlib import Path
from unittest.mock import patch
from zoneinfo import ZoneInfo

from django.contrib.auth import get_user_model
from django.core.management import call_command
from django.core.management.base import CommandError
from django.test import TestCase
from django.utils import timezone

from .models import FeedSnapshot, Formation, Injury, Match, Player, Squad, SquadPlayer, SyncState, TacticsBoard
from .services import espn, sync
from .services.feeds import refresh, save_report
from .services.lineups import layout
from .services.predictions import predict_upcoming
from .services.queries import city_players, current_injuries

BEIJING = ZoneInfo("Asia/Shanghai")


def make_formation():
    return Formation.objects.create(code="4-3-3", slots=[
        dict(role="GK" if i == 0 else "MF", **slot)
        for i, slot in enumerate(layout("4-3-3").values())])


def make_official(match, formation, side):
    squad = Squad.objects.create(match=match, formation=formation, side=side, kind="official")
    return squad


class EarlyKickoffSyncTests(TestCase):
    """2026-12-30 04:15（北京时间）开球场景的 due 与重试窗口。"""

    def setUp(self):
        self.kickoff = datetime(2026, 12, 30, 4, 15, tzinfo=BEIJING)
        self.match = Match.objects.create(
            source="espn", external_id="everton", kickoff=self.kickoff,
            competition="Premier League", opponent_en="Everton", is_home=False)

    def at(self, hour, minute):
        return datetime(2026, 12, 30, hour, minute, tzinfo=BEIJING)

    def test_due_windows_before_kickoff(self):
        # T-180=01:15、T-75=03:00、T-20=03:55，时区换算无误。
        self.assertEqual(sync.next_check("espn", self.at(0, 0)), self.at(1, 15))
        self.assertEqual(sync.next_check("espn", self.at(1, 15)), self.at(3, 0))
        # 01:15 窗口延迟到 02:10 才成功时，下一个窗口仍是 03:00。
        self.assertEqual(sync.next_check("espn", self.at(2, 10)), self.at(3, 0))

    def test_missing_official_lineup_retries_every_15_minutes(self):
        # 03:22 检查后官方首发仍未出：15 分钟重试，不跳到 T-20 之后或赛后。
        self.assertEqual(sync.next_check("espn", self.at(3, 22)), self.at(3, 37))
        self.assertEqual(sync.next_check("espn", self.at(3, 55)), self.at(4, 10))
        # 错过赛前窗口、甚至开球后仍未抓到首发，也保持近-term 重试。
        self.assertEqual(sync.next_check("espn", self.at(4, 10)), self.at(4, 25))
        self.match.status = "live"
        self.match.save(update_fields=["status"])
        self.assertEqual(sync.next_check("espn", self.at(4, 30)), self.at(4, 45))

    def test_official_lineup_captured_stops_frequent_retry(self):
        formation = make_formation()
        make_official(self.match, formation, "city")
        # 只有一侧正式名单仍算未齐，继续重试。
        self.assertEqual(sync.next_check("espn", self.at(3, 22)), self.at(3, 37))
        make_official(self.match, formation, "opp")
        # 双方齐全后恢复常规窗口：T-20 与赛后 +135，不再 15 分钟频繁检查。
        self.assertEqual(sync.next_check("espn", self.at(3, 22)), self.at(3, 55))
        self.assertEqual(sync.next_check("espn", self.at(3, 55)), self.at(6, 30))
        self.assertEqual(sync.next_check("espn", self.at(4, 30)), self.at(6, 30))

    @patch.object(espn, "fetch", side_effect=TimeoutError)
    def test_failure_near_match_retries_in_15_minutes(self, fetch):
        now = self.at(3, 22)
        with patch.object(sync.timezone, "now", return_value=now):
            with self.assertRaises(sync.SyncError):
                sync.run("espn")
        state = SyncState.objects.get(pk="espn")
        self.assertEqual(state.last_error, "TimeoutError")
        self.assertEqual(state.next_check, self.at(3, 37))

    @patch("football.management.commands.sync_football.refresh", return_value=[])
    @patch("football.management.commands.sync_football.supplement", return_value=0)
    @patch.object(espn, "fetch", side_effect=TimeoutError)
    def test_scheduler_heartbeat_recorded_even_on_failure(self, fetch, supplement, refresh_mock):
        with self.assertRaises(CommandError):
            call_command("sync_football", source="espn", scheduled=True)
        scheduler = SyncState.objects.get(pk="scheduler")
        self.assertIsNotNone(scheduler.last_success)
        self.assertEqual(scheduler.last_error, "SyncError")
        self.assertIsNotNone(scheduler.next_check)


class DueCheckScriptTests(TestCase):
    def load_script(self):
        path = Path(__file__).resolve().parents[2] / ".github" / "scripts" / "due_check.py"
        spec = importlib.util.spec_from_file_location("due_check", path)
        module = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(module)
        return module

    def test_is_due_semantics(self):
        module = self.load_script()
        now = datetime(2026, 12, 30, 3, 22, tzinfo=BEIJING)
        future = "2026-12-30T03:37:00+08:00"
        past = "2026-12-30T03:00:00+08:00"
        self.assertFalse(module.is_due({"espn": {"due": future}, "feeds": {"due": None}}, now))
        self.assertTrue(module.is_due({"espn": {"due": past}, "feeds": {"due": None}}, now))
        self.assertTrue(module.is_due({"espn": {"due": future}, "feeds": {"due": past}}, now))
        self.assertTrue(module.is_due({"espn": {"due": None}, "feeds": {"due": None}}, now))


class UpdatesApiTests(TestCase):
    def test_updates_reports_truthful_diagnostics(self):
        now = timezone.now()
        SyncState.objects.create(source="espn", last_success=now - timedelta(hours=3),
                                 next_check=now - timedelta(minutes=100), last_error="TimeoutError")
        SyncState.objects.create(source="feeds", last_success=now - timedelta(hours=1),
                                 next_check=now + timedelta(hours=1),
                                 last_error="ratings, press:123:Some Publisher, ins:somehandle")
        SyncState.objects.create(source="scheduler", last_success=now - timedelta(minutes=100),
                                 last_error="SyncError")
        SyncState.objects.create(source="instagram", last_error="unauthorized")
        FeedSnapshot.objects.create(key="ratings", data={})
        FeedSnapshot.objects.filter(pk="ratings").update(checked_at=now - timedelta(days=8))
        FeedSnapshot.objects.create(key="ins:archive", data={})

        response = self.client.get("/api/squad/updates/")
        self.assertEqual(response["Cache-Control"], "no-store")
        data = response.json()
        self.assertTrue(data["espn"]["failed"])
        self.assertEqual(data["espn"]["error_category"], "TimeoutError")
        self.assertTrue(data["espn"]["overdue"])
        self.assertGreaterEqual(data["espn"]["overdue_minutes"], 100)
        # 类别不暴露媒体名与账号 handle 等内部细节。
        self.assertEqual(data["feeds"]["error_category"], "ratings, press, instagram")
        self.assertTrue(data["scheduler"]["overdue"])
        self.assertTrue(data["ratings"]["failed"])
        self.assertTrue(data["ratings"]["overdue"])
        self.assertIs(data["instagram"]["authorized"], False)
        self.assertFalse(data["instagram"]["failed"])

    def test_instagram_authorized_unknown_without_record(self):
        data = self.client.get("/api/squad/updates/").json()
        self.assertIsNone(data["instagram"]["authorized"])
        self.assertIsNone(data["instagram"]["checked_at"])
        self.assertIsNone(data["espn"]["success"])

    def test_health_reports_database_engine_only(self):
        data = self.client.get("/api/health/").json()
        self.assertEqual(data["database_engine"], "sqlite")
        self.assertTrue(data["database"])

    @patch("football.services.player_stats.refresh_player_stats", return_value=[])
    @patch("football.services.media.refresh_media", return_value=[])
    def test_feeds_records_instagram_unauthorized(self, media, stats):
        FeedSnapshot.objects.create(key="ratings", data={})
        with patch.dict(os.environ):
            os.environ.pop("IG_ACCESS_TOKEN", None)
            os.environ.pop("IG_BUSINESS_ID", None)
            messages = refresh()
        self.assertIn("ins: not connected", messages)
        self.assertEqual(SyncState.objects.get(pk="instagram").last_error, "unauthorized")


class RosterIsolationTests(TestCase):
    def setUp(self):
        self.players = [
            Player.objects.create(source="espn", external_id=str(i), name_en=f"Player {i}",
                                  position="GK" if i == 1 else "MF", number=i, in_city_roster=True)
            for i in range(1, 13)]
        # 离队/外租球员不在一队名单内，不得混入当前名单与伤停。
        self.departed = Player.objects.create(
            source="espn", external_id="99", name_en="Departed", position="FW", in_city_roster=False)
        self.loan = Player.objects.create(
            source="espn", external_id="98", name_en="On Loan", position="FW", in_city_roster=False)
        Player.objects.create(source="api-football", external_id="1", name_en="Other Source",
                              position="MF", in_city_roster=True)

    def test_city_players_excludes_departed_loan_and_other_source(self):
        ids = set(city_players().values_list("external_id", flat=True))
        self.assertEqual(ids, {str(i) for i in range(1, 13)})

    def test_current_injuries_excludes_departed(self):
        Injury.objects.create(player=self.departed, source="espn", external_id="d1",
                              kind="injury", started_on=timezone.localdate())
        Injury.objects.create(player=self.players[0], source="espn", external_id="c1",
                              kind="injury", started_on=timezone.localdate())
        self.assertEqual([i.player_id for i in current_injuries()], [self.players[0].pk])

    def test_injury_update_does_not_overwrite_saved_prediction(self):
        formation = make_formation()
        now = timezone.now()
        finished = Match.objects.create(
            source="espn", external_id="past", kickoff=now - timedelta(days=3),
            competition="Cup", opponent_en="Past", is_home=True,
            status="finished", city_score=1, opponent_score=0)
        official = make_official(finished, formation, "city")
        for player, (grid, point) in zip(self.players, layout("4-3-3").items()):
            SquadPlayer.objects.create(squad=official, player=player, is_starter=True,
                                       role=player.position, number=player.number, grid=grid, **point)
        upcoming = Match.objects.create(
            source="espn", external_id="next", kickoff=now + timedelta(days=2),
            competition="Cup", opponent_en="Next", is_home=True)
        self.assertEqual(predict_upcoming(), 1)
        predicted = Squad.objects.get(match=upcoming, kind="predicted")
        saved_entries = sorted(predicted.entries.values_list("player_id", "is_starter"))
        user = get_user_model().objects.create_user(username="coach")
        board_data = {"frames": [{"x": 50}], "note": "我的预测"}
        board = TacticsBoard.objects.create(owner=user, squad=predicted, title="草稿", data=board_data)

        # 伤停更新只新增伤停记录并生成新版预测，不改旧预测快照与个人存档。
        report = {"publisher": "Sports Mole", "formation": "4-3-3",
                  "xi": [p.external_id for p in self.players[:11]],
                  "absences": [{"id": self.players[1].external_id, "reason": "knock",
                                "kind": "injury", "doubtful": False}]}
        save_report("press:next:Sports Mole", report, upcoming, self.players)
        board.refresh_from_db()
        self.assertEqual(board.data, board_data)
        self.assertEqual(sorted(predicted.entries.values_list("player_id", "is_starter")), saved_entries)
        self.assertTrue(Injury.objects.filter(player=self.players[1], match=upcoming).exists())
