"""英超对手阵容解析/失败保留测试，不依赖外网。"""
from django.test import TestCase
from football.models import FeedSnapshot
from football.services import opponents

TEAMS = {"sports": [{"leagues": [{"teams": [
    {"team": {"id": "382", "displayName": "Manchester City"}},
    {"team": {"id": "359", "displayName": "Arsenal", "shortDisplayName": "Arsenal", "abbreviation": "ARS"}},
    {"team": {"id": "368", "displayName": "Everton", "abbreviation": "EVE"}},
] + [{"team": {"id": str(400 + i), "displayName": f"Team {i}"}} for i in range(10)]}]}]}
ROSTER = {"athletes": [
    {"id": "1", "displayName": "Bukayo Saka", "jersey": "7", "position": {"abbreviation": "F", "displayName": "Forward"}},
    {"id": "2", "displayName": "David Raya", "jersey": "1", "position": {"abbreviation": "G", "displayName": "Goalkeeper"}},
] + [{"id": str(10 + i), "displayName": f"Player {i}", "jersey": str(i + 2),
      "position": {"abbreviation": "M"}} for i in range(10)]}

class OpponentsTests(TestCase):
    def test_parse_excludes_city_and_sorts_roster(self):
        teams = opponents.parse_teams(TEAMS)
        self.assertNotIn("382", [t["id"] for t in teams])
        players = opponents.parse_roster(ROSTER)
        self.assertEqual(players[0]["name_en"], "David Raya")
        self.assertEqual(players[0]["position"], "GK")
        self.assertIn({"id": "1", "name_en": "Bukayo Saka", "number": 7,
                       "position": "FW", "position_name": "Forward"}, players)

    def test_collect_skips_failed_team(self):
        def get(path):
            if path.startswith("eng.1/teams?"):
                return TEAMS
            if "/368/" in path:
                raise ValueError("HTTP 500")
            return ROSTER
        result = opponents.collect(get=get)
        self.assertEqual(result["failed_teams"], ["Everton"])
        self.assertTrue(all(len(t["players"]) >= 11 for t in result["teams"]))

    def test_empty_snapshot_note(self):
        self.assertEqual(opponents.opponents_for()["teams"], [])
        FeedSnapshot.objects.create(pk="opponents", data={"source": "ESPN", "teams": [{"id": "359"}]})
        self.assertEqual(len(opponents.opponents_for()["teams"]), 1)

class FmCaTests(TestCase):
    def test_parse_and_attach_ca(self):
        html = '<script id="club-roster-json">{"p":[{"n":"Bukayo Saka","ca":180},{"n":"Bad","ca":0}]}</script>'
        ca = opponents.parse_fm_ca(html)
        players = [{"name_en": "Bukayo Saka"}, {"name_en": "Unknown Kid"}]
        self.assertEqual(opponents.attach_ca(players, ca), 1)
        self.assertEqual(players[0]["ca"], 180)
        self.assertIsNone(players[1]["ca"])

    def test_collect_attaches_ca_and_coverage(self):
        html = '<script id="club-roster-json">{"p":[{"n":"Bukayo Saka","ca":180},{"n":"David Raya","ca":170}]}</script>'
        result = opponents.collect(get=lambda path: TEAMS if path.startswith("eng.1/teams?") else ROSTER,
                                   fm_fetch=lambda url: html)
        arsenal = [t for t in result["teams"] if t["name_en"] == "Arsenal"][0]
        saka = [p for p in arsenal["players"] if p["name_en"] == "Bukayo Saka"][0]
        self.assertEqual(saka["ca"], 180)
        self.assertIn("ca_coverage", result)
        self.assertGreater(result["ca_coverage"]["matched"], 0)

class OpponentsBackfillTests(TestCase):
    def test_fresh_snapshot_without_ca_coverage_forces_refresh(self):
        """CA 上线前旧快照即使在周更窗口内也补抓，否则整周显示未匹配。"""
        from unittest.mock import patch
        from football.services.feeds import refresh
        FeedSnapshot.objects.create(key="ratings", data={})
        FeedSnapshot.objects.create(key="opponents", data={"source": "ESPN", "teams": []})
        fresh = {"source": "ESPN 名单 + FM27 CA", "teams": [{"id": "359", "players": [
            {"name_en": "Bukayo Saka", "ca": 180}]}],
            "ca_coverage": {"matched": 1, "total": 1, "rate": 1}}
        with patch("football.services.opponents.collect", return_value=fresh) as collect, \
             patch("football.services.media.refresh_media", return_value=[]), \
             patch("football.services.player_stats.refresh_player_stats", return_value=[]):
            refresh()
        collect.assert_called_once()
        snap = FeedSnapshot.objects.get(pk="opponents")
        self.assertEqual(snap.data["teams"][0]["players"][0]["ca"], 180)
