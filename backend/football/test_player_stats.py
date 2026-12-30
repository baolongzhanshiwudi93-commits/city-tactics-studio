"""球员赛后数据解析/本站评分/失败保留测试，不依赖外网。"""
from datetime import timedelta

from django.test import TestCase
from django.utils import timezone

from football.models import FeedSnapshot, Match
from football.services import player_stats


def row(pid, name, jersey, role, starter, **stats):
    base = {"appearances": 1, "totalGoals": 0, "goalAssists": 0, "yellowCards": 0,
            "redCards": 0, "ownGoals": 0, "totalShots": 0, "shotsOnTarget": 0,
            "foulsCommitted": 0, "foulsSuffered": 0, "goalsConceded": 0}
    base.update(stats)
    return {"starter": starter, "jersey": str(jersey),
            "athlete": {"id": str(pid), "displayName": name},
            "position": {"abbreviation": role},
            "stats": [{"name": k, "value": float(v)} for k, v in base.items()]}


def summary():
    city = [row(1, "Keeper", 1, "G", True, saves=3),
            row(9, "Striker", 9, "F", True, totalGoals=2, shotsOnTarget=3, totalShots=4),
            row(17, "Sub", 17, "M", False, yellowCards=1)]
    city += [row(20 + i, f"City{i}", 20 + i, "M", True) for i in range(9)]
    opp = [row(101, "Opp Keeper", 1, "G", True, saves=2, goalsConceded=2),
           row(102, "Sent Off", 4, "D", True, redCards=1, goalsConceded=2)]
    opp += [row(110 + i, f"Opp{i}", 10 + i, "M", True, goalsConceded=2) for i in range(9)]
    opp.append(row(199, "Unused", 99, "F", False, appearances=0))
    return {"rosters": [
                {"team": {"id": "382", "displayName": "Manchester City"}, "roster": city},
                {"team": {"id": "368", "displayName": "Everton"}, "roster": opp}],
            "keyEvents": [
                {"type": {"type": "substitution"}, "clock": {"displayValue": "64'"},
                 "participants": [{"athlete": {"id": "17"}}, {"athlete": {"id": "20"}}]},
                {"type": {"type": "red-card"}, "clock": {"displayValue": "70'"},
                 "participants": [{"athlete": {"id": "102"}}]}]}


class PlayerStatsTests(TestCase):
    def setUp(self):
        self.match = Match.objects.create(
            source="espn", external_id="401879192", competition="Premier League",
            opponent_en="Everton", is_home=False, status="finished",
            city_score=2, opponent_score=0,
            kickoff=timezone.now() - timedelta(hours=5))

    def test_parse_minutes_and_only_appeared(self):
        data = player_stats.parse_summary(summary())
        city = {p["name"]: p for p in data["sides"]["city"]["players"]}
        opp = {p["name"]: p for p in data["sides"]["opp"]["players"]}
        self.assertEqual(city["Sub"]["minutes"], 26)  # 64' 换上
        self.assertEqual(city["City0"]["minutes"], 64)  # 64' 被换下
        self.assertEqual(city["Striker"]["minutes"], 90)
        self.assertEqual(opp["Sent Off"]["minutes"], 70)
        self.assertNotIn("Unused", opp)
        self.assertNotIn("accuratePasses", city["Striker"]["stats"])  # ESPN 无此字段不编造

    def test_rating_rules(self):
        data = player_stats.parse_summary(summary())
        city = {p["name"]: p for p in data["sides"]["city"]["players"]}
        opp = {p["name"]: p for p in data["sides"]["opp"]["players"]}
        self.assertGreater(city["Striker"]["rating"], 8.0)  # 梅开二度高分
        self.assertGreater(city["Keeper"]["rating"], 6.9)  # 零封+3扑救加分
        self.assertLess(opp["Sent Off"]["rating"], 5.0)  # 红牌+失球扣分
        self.assertEqual(player_stats.rating("FW", {"totalGoals": 9}, 90), 10.0)
        self.assertEqual(player_stats.rating("DF", {"redCards": 1, "ownGoals": 2}, 90), 4.0)

    def test_refresh_saves_and_failure_keeps_old(self):
        header = {"id": "401879192", "date": self.match.kickoff.isoformat(),
                  "league": {"name": "English Premier League"},
                  "competitions": [{"date": self.match.kickoff.isoformat(),
                                    "status": {"type": {"name": "STATUS_FULL_TIME", "state": "post"}},
                                    "competitors": [
                                        {"homeAway": "home", "id": "368", "score": "0",
                                         "team": {"displayName": "Everton"}},
                                        {"homeAway": "away", "id": "382", "score": "2",
                                         "team": {"displayName": "Manchester City"}}]}]}
        payload = {**summary(), "header": header}
        messages = player_stats.refresh_player_stats(fetch_summary=lambda fid: payload)
        self.assertTrue(any("ok" in m for m in messages))
        saved = FeedSnapshot.objects.get(pk="player-stats:401879192")
        self.assertEqual(len(saved.data["sides"]["city"]["players"]), 12)
        # 完整快照不再重抓
        self.assertEqual(player_stats.refresh_player_stats(
            fetch_summary=lambda fid: 1 / 0), [])
        # 抓取失败保留旧快照
        FeedSnapshot.objects.filter(pk="player-stats:401879192").update(
            data={"sides": {}}, checked_at=timezone.now() - timedelta(hours=4))
        messages = player_stats.refresh_player_stats(
            fetch_summary=lambda fid: (_ for _ in ()).throw(ValueError("down")))
        self.assertTrue(any("ValueError" in m for m in messages))
        self.assertEqual(FeedSnapshot.objects.get(
            pk="player-stats:401879192").data, {"sides": {}})
