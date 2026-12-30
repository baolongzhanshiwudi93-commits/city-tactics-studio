"""接口契约：只读阵容、名单分页、伤停时效和个人战术板隔离。"""
from datetime import timedelta

from django.contrib.auth import get_user_model
from django.utils import timezone
from rest_framework.test import APIClient, APITestCase

from .models import Formation, Injury, Match, Player, Squad, SquadPlayer, SyncState, TacticsBoard
from .services.lineups import layout


class FootballApiTests(APITestCase):
    @classmethod
    def setUpTestData(cls):
        cls.now = timezone.now()
        cls.players = [
            Player.objects.create(source="espn", external_id=str(i), number=i, position="GK" if i == 1 else "MF",
                                  name_en=f"Player {i}", in_city_roster=i <= 12)
            for i in range(1, 14)
        ]
        cls.formation = Formation.objects.create(code="4-3-3", slots=[
            dict(role="GK" if i == 0 else "MF", **slot)
            for i, slot in enumerate(layout("4-3-3").values())
        ])
        cls.match = Match.objects.create(source="espn", external_id="1", kickoff=cls.now - timedelta(days=1),
                                         is_home=False, opponent_en="Other", competition="Cup",
                                         status="finished", city_score=2, opponent_score=1)
        cls.squad = cls.make_squad(cls.match, "official")

    @classmethod
    def make_squad(cls, match, kind, revision=1, side="city"):
        squad = Squad.objects.create(match=match, formation=cls.formation, side=side,
                                     kind=kind, revision=revision)
        for player, (grid, point) in zip(cls.players, layout("4-3-3").items()):
            SquadPlayer.objects.create(squad=squad, player=player, is_starter=True, role=player.position,
                                       number=player.number, grid=grid, **point)
        SquadPlayer.objects.create(squad=squad, player=cls.players[11], role="SUB", is_starter=False)
        return squad

    def test_forecast_replaces_unavailable_starter_and_reuses_snapshot(self):
        from .services.predictions import predict_upcoming
        match = Match.objects.create(source="espn", external_id="forecast", kickoff=self.now + timedelta(days=2),
                                     competition="Cup", opponent_en="Next", is_home=True)
        for slot, grid in zip(self.squad.entries.order_by("pk"), layout("4-3-3")):
            slot.grid = grid
            slot.save(update_fields=["grid"])
        Injury.objects.create(match=match, player=self.players[2], kind="suspension", source="espn", external_id="1")
        self.assertEqual(predict_upcoming(), 1)
        self.assertEqual(predict_upcoming(), 0)
        result = self.client.get("/api/squad/current/?kind=predicted").json()
        self.assertEqual(result["match"]["id"], match.pk)
        starters = {e["player"]["id"] for e in result["entries"] if e["is_starter"]}
        self.assertEqual(len(starters), 11)
        self.assertNotIn(self.players[2].pk, starters)
        self.assertIn(self.players[11].pk, starters)
        self.assertTrue(self.squad.entries.filter(player=self.players[2]).exists())

    def test_current_squad_distinguishes_revision_side_and_prediction(self):
        upcoming = Match.objects.create(source="studio", external_id="2", kickoff=self.now + timedelta(days=1),
                                        opponent_zh="对方", competition="联赛", is_home=True)
        prediction = self.make_squad(upcoming, "predicted")
        latest = self.make_squad(self.match, "official", revision=2)
        self.make_squad(self.match, "official", side="opp")
        SyncState.objects.create(source="espn", last_success=self.now, last_error="TimeoutError")
        with self.assertNumQueries(3):
            response = self.client.get("/api/squad/current/")
        self.assertEqual(response.status_code, 200)
        data = response.json()
        self.assertEqual(data["id"], latest.pk)
        self.assertTrue(data["sync_failed"])
        self.assertTrue(data["last_success"])
        self.assertEqual(data["formation"], "4-3-3")
        self.assertEqual(data["match"]["city_score"], 2)
        self.assertEqual(len(data["entries"]), 12)
        self.assertIsInstance(data["entries"][0]["x"], (float, int))
        self.assertEqual(data["entries"][0]["player"]["name_en"], "Player 1")
        self.assertIsNone(data["entries"][-1]["x"])
        self.assertEqual(self.client.get("/api/squad/current/?kind=predicted").json()["id"], prediction.pk)
        self.assertEqual(self.client.get("/api/squad/current/?kind=bad").status_code, 400)
        upcoming.kickoff = self.now - timedelta(days=2)
        upcoming.save()
        self.assertEqual(self.client.get("/api/squad/current/?kind=predicted").status_code, 404)
        Squad.objects.all().delete()
        self.assertEqual(self.client.get("/api/squad/current/").status_code, 404)

    def test_match_events_are_read_only_and_not_duplicated_across_sources(self):
        self.match.events = [{"id": "1", "type": "goal", "scoringPlay": True, "fieldPositionX": 90}]
        self.match.save()
        Match.objects.create(source="studio", external_id="legacy", kickoff=self.match.kickoff,
                             competition="Cup", opponent_en="Other", is_home=False, status="finished",
                             city_score=2, opponent_score=1)
        result = self.client.get("/api/matches/?status=finished").json()
        self.assertEqual(result["count"], 1)
        self.assertEqual(result["results"][0]["events"], self.match.events)
        self.assertEqual(self.client.get("/api/matches/?status=bad").status_code, 400)
        self.assertEqual(self.client.get(f"/api/matches/{self.match.pk}/").status_code, 200)
        self.assertEqual(self.client.post("/api/matches/", {}, format="json").status_code, 405)

    def test_players_filter_and_pagination(self):
        page = self.client.get("/api/players/?page_size=5&page=2").json()
        self.assertEqual((page["count"], len(page["results"])), (12, 5))
        self.assertTrue(page["next"])
        self.assertTrue(page["previous"])
        self.assertEqual(self.client.get("/api/players/?position=GK").json()["count"], 1)
        self.assertEqual(self.client.get("/api/players/?search=Player%2012").json()["count"], 1)
        self.assertEqual(self.client.get("/api/players/?position=bad").status_code, 400)
        self.assertEqual(self.client.post("/api/players/", {}, format="json").status_code, 405)

    def test_absences_only_include_current_city_reports(self):
        today = timezone.localdate()
        for index, changes in enumerate([dict(ended_on=today), dict(match=self.match), {}, {}]):
            Injury.objects.create(source="espn", external_id=str(index), kind="injury",
                                  player=self.players[12 if index == 2 else 0],
                                  started_on=today - timedelta(days=2), **changes)
        data = self.client.get("/api/injuries/").json()
        self.assertEqual(data["count"], 1)
        self.assertEqual(data["results"][0]["player"]["id"], self.players[0].pk)
        Injury.objects.all().delete()
        self.assertFalse(self.client.get("/api/injuries/").json()["coverage_confirmed"])

    def test_workbench_versions_and_limits(self):
        url = "/api/tactics-boards/"
        self.client.force_login(get_user_model().objects.create_user(username="editor"))
        phases = ("BUILD_UP", "PROGRESSION", "FINAL_THIRD", "TRANSITION_ATTACK", "TRANSITION_DEFENSE", "OOP_LOW")
        data = {"v": 2, "homeSquad": [{"id": str(i)} for i in range(11)],
                "sixPhaseTactics": {p: {} for p in phases},
                "drawings": [{"id": "a", "scope": "BUILD_UP", "points": [{"x": 5, "y": 20}]}]}
        payload = {"title": "工作台", "schema_version": 2, "data": data}
        saved = self.client.post(url, payload, format="json")
        self.assertEqual(saved.status_code, 201, saved.data)
        self.assertEqual(self.client.get(url).json()["count"], 0)
        self.assertEqual(self.client.get(url+"?schema_version=2").json()["results"][0]["data"], data)
        detail = f"{url}{saved.json()['id']}/"
        self.assertEqual(self.client.get(detail).status_code, 404)
        for change in ({"schema_version": 1}, {"data": {**data, "note": "字"*67000}},
                       {"data": {**data, "drawings": [{}]}}, {"data": {**data, "homeSquad": []}}):
            self.assertEqual(self.client.post(url, {**payload, **change}, format="json").status_code, 400)
        self.client.force_login(get_user_model().objects.create_user(username="visitor"))
        self.assertEqual(self.client.delete(detail+"?schema_version=2").status_code, 404)

    def test_boards_are_private_and_validate_payload(self):
        owner = get_user_model().objects.create_user(username="one")
        other = get_user_model().objects.create_user(username="two")
        url = "/api/tactics-boards/"
        payload = {"title": "左路推进", "squad": self.squad.pk, "data": {"frames": [{"x": 25}]},
                   "owner": other.pk}
        self.assertEqual(self.client.get(url).status_code, 403)
        self.assertEqual(self.client.post(url, payload, format="json").status_code, 403)
        client = APIClient(enforce_csrf_checks=True)
        client.force_login(owner)
        self.assertEqual(client.post(url, payload, format="json").status_code, 403)
        self.client.force_login(owner)
        for changes in ({"data": []}, {"squad": 9999}, {"title": " "}, {"schema_version": 0}):
            self.assertEqual(self.client.post(url, {**payload, **changes}, format="json").status_code, 400)
        saved = self.client.post(url, payload, format="json")
        self.assertEqual(saved.status_code, 201)
        self.assertEqual(TacticsBoard.objects.get().owner_id, owner.pk)
        self.assertEqual(self.client.get(url).json()["results"][0]["data"], payload["data"])
        self.client.force_login(other)
        self.assertEqual(self.client.get(url).json()["count"], 0)
        self.assertEqual(self.client.get(f"{url}{saved.json()['id']}/").status_code, 404)
