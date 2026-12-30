"""阵容快照、示例导入与战术板关联的回归测试。"""
from datetime import timedelta
from io import StringIO
from unittest.mock import patch

from django.contrib.auth import get_user_model
from django.core.exceptions import ValidationError
from django.core.management import call_command
from django.utils import timezone
from django.db import IntegrityError, transaction
from django.test import TestCase, override_settings

from .models import Formation, Injury, Match, Player, Squad, SquadPlayer, SyncState, TacticsBoard
from .services import api_football, club_results, espn, studio, sync
from .services.lineups import layout
from .services.feeds import Article, parse_lineup, refresh, save_report


class DemoTests(TestCase):
    @patch.object(club_results, "fetch")
    def test_only_unambiguous_missing_results_are_supplemented(self, fetch):
        kickoff = timezone.now() - timedelta(hours=6)
        def fixture(number, home=False, **fields):
            return Match.objects.create(source="espn", external_id=number, opponent_en="Newcastle United",
                                        is_home=home, kickoff=kickoff, competition="Cup", **fields)
        game = fixture("100")
        other = fixture("101", home=True)
        known = fixture("102", status="finished", city_score=4, opponent_score=0)
        html = f"""<li class="fixture fixtures-list-item" aria-label="Newcastle United versus Manchester City">
            <time class="fixture-header__competition-time" datetime="{(kickoff+timedelta(hours=2)).isoformat()}"></time>
            <div class="fixture-body__score-goals" aria-label="Newcastle United score is 1"></div>
            <div class="fixture-body__score-goals" aria-label="Manchester City score is 2"></div></li>"""
        fetch.return_value = html * 2
        self.assertEqual(club_results.supplement(), 0)
        fetch.return_value = html
        self.assertEqual(club_results.supplement(), 1)
        self.assertEqual(club_results.supplement(), 0)
        for row in (game, other, known):
            row.refresh_from_db()
        self.assertEqual((game.city_score, game.opponent_score, game.kickoff), (2, 1, kickoff))
        self.assertEqual((game.data_fetched_at, game.source_url, game.events), (None, club_results.RESULTS, []))
        self.assertEqual((known.city_score, other.city_score), (4, None))

    def test_preview_then_repeat(self):
        models = [Formation, Match, Player, Squad, SquadPlayer, Injury, TacticsBoard]
        call_command("seed_demo", dry_run=True, stdout=StringIO())
        self.assertFalse(any(model.objects.exists() for model in models))
        for _ in range(2):
            call_command("seed_demo", stdout=StringIO())
            self.assertEqual([m.objects.count() for m in models], [1, 1, 14, 1, 13, 1, 0])
        self.assertEqual(SquadPlayer.objects.filter(is_starter=True).count(), 11)


class SnapshotTests(TestCase):
    @classmethod
    def setUpTestData(cls):
        call_command("seed_demo", stdout=StringIO())
        cls.squad = Squad.objects.get()

    def test_pitch_limits(self):
        starters = self.squad.entries.filter(is_starter=True)
        for changes in ({"x": 101}, {"y": None}, {"grid": "1:1"}):
            with self.subTest(changes=changes), self.assertRaises(IntegrityError), transaction.atomic():
                starters.update(**changes)
        with self.assertRaises(IntegrityError), transaction.atomic():
            self.squad.entries.filter(is_starter=False).update(x=50, y=50)

    def test_template_requires_distinct_slots(self):
        template = self.squad.formation
        template.slots[1] = template.slots[0]
        with self.assertRaises(ValidationError):
            template.full_clean()

    def test_prediction_is_independent_of_official_lineup_and_board(self):
        fields = {"match": self.squad.match, "formation": self.squad.formation,
                  "side": self.squad.side, "kind": Squad.Kind.PREDICTED}
        prediction = Squad.objects.create(**fields)
        with self.assertRaises(IntegrityError), transaction.atomic():
            Squad.objects.create(**fields)
        user = get_user_model().objects.create_user(username="coach")
        data = {"frames": [{"x": 50, "y": 12.25}], "phase": "控球"}
        board = TacticsBoard.objects.create(owner=user, squad=prediction, title="演练", data=data)
        prediction.delete()
        board.refresh_from_db()
        self.assertIsNone(board.squad_id)
        self.assertEqual(board.data, data)
        self.assertEqual(self.squad.entries.count(), 13)


class SyncTests(TestCase):
    @patch.object(espn, "get")
    def test_recent_ten_and_early_lineup(self, get):
        now = timezone.now()
        def game(i):
            kickoff = now + (timedelta(minutes=55) if not i else -timedelta(days=i*7))
            state = "post" if i else "pre"
            return dict(id=str(i), league={"name": "Cup", "slug": "eng.1"}, competitions=[dict(
                date=kickoff.isoformat(), status={"type": {"name": state, "state": state}},
                competitors=[dict(id="382", homeAway="home", score="1"),
                             dict(id="9", team={"displayName": "Test"}, homeAway="away", score="0")])])

        def read(path):
            if path.endswith("/roster"):
                return dict(team={"id": "382"}, athletes=[{}]*11)
            if "schedule?" in path:
                return {"events": [game(0)] if path.endswith("true") else [game(i) for i in range(1, 12)]}
            if path == espn.SUMMARY+"2":
                raise TimeoutError()
            return {"header": game(int(path.split("=")[1])), "rosters": [{}]}
        get.side_effect = read
        self.assertEqual(set(espn.fetch(now)[2]), {str(i) for i in range(11)})

    def test_daily_window_and_post_match_check(self):
        morning = timezone.localtime().replace(hour=8, minute=0, second=0, microsecond=0)
        Match.objects.create(source="espn", external_id="7", kickoff=morning + timedelta(hours=2),
                             competition="Cup", opponent_en="Test", is_home=False)
        self.assertEqual(sync.next_check("espn", morning - timedelta(minutes=1)), morning)
        self.assertEqual(sync.next_check("espn", morning), morning + timedelta(minutes=45))
        # T-60 起官方首发未齐时 15 分钟重试，不再等到 T-20 或赛后窗口。
        self.assertEqual(sync.next_check("espn", morning+timedelta(hours=1)), morning + timedelta(minutes=75))
        self.assertEqual(sync.next_check("espn", morning+timedelta(hours=2)), morning + timedelta(hours=2, minutes=15))
        self.assertEqual(sync.next_check("espn", morning-timedelta(hours=2)), morning-timedelta(hours=1))
        # 赛后 300 分钟内首发仍缺失同样保持重试，超过后才回到每日窗口。
        self.assertEqual(sync.next_check("espn", morning+timedelta(hours=5)), morning+timedelta(hours=5, minutes=15))
        self.assertEqual(sync.next_check("espn", morning+timedelta(hours=7)), morning+timedelta(days=1))

    def test_media_window_and_name_resolution(self):
        players = [Player(external_id=str(i), name_en="City "+name, position="MF" if i else "GK")
                   for i, name in enumerate("ABCDEFGHIJK")]
        now = timezone.now()
        page = Article(f'<time datetime="{(now+timedelta(days=1)).isoformat()}"></time>'
                       f'<time data-local-datetime="datetime" datetime="{now.isoformat()}"></time>'
                       '<p><strong>Predicted XI (4-2-3-1):</strong> A; B,C,D,E; F,G; H,I,J; K</p>'
                       '<p>Predicted XI: Q; W; D</p>')
        self.assertEqual(parse_lineup(page, players, now+timedelta(days=1))["xi"][1:5], ["4", "3", "2", "1"])
        with self.assertRaises(ValueError):
            parse_lineup(page, players, now+timedelta(days=6))
        with self.assertRaises(ValueError):
            parse_lineup(page, players+[Player(name_en="Other F", external_id="20")], now+timedelta(hours=1))

    @patch("football.services.media.refresh_media", new=lambda now: [])
    @patch("football.services.opponents.collect", new=lambda: {"ca_coverage": 1})
    @patch("football.services.feeds.ratings", side_effect=OSError)
    def test_feed_failure_retries_once_and_preserves_data(self, read):
        from .models import FeedSnapshot
        FeedSnapshot.objects.create(key="ratings", data={"saved": 1})
        FeedSnapshot.objects.update(checked_at=timezone.now()-timedelta(days=8))
        refresh()
        self.assertEqual(refresh(retry_only=True), [])
        SyncState.objects.filter(pk="feeds").update(next_check=timezone.now())
        refresh(retry_only=True)
        self.assertEqual(refresh(retry_only=True), [])
        self.assertEqual(read.call_count, 2)
        self.assertEqual(FeedSnapshot.objects.get(key="ratings").data, {"saved": 1})

    def test_absence_belongs_to_matching_team_and_game(self):
        match = Match.objects.create(source="espn", external_id="7", kickoff=timezone.now()+timedelta(days=1),
                                     competition="Cup", opponent_en="Test", is_home=False)
        players = [Player.objects.create(source="espn", external_id=str(i), name_en="City "+name,
                                         position="MF" if i else "GK") for i, name in enumerate("ABCDEFGHIJKL")]
        html = (f'<meta property="article:published_time" content="{timezone.now().isoformat()}">'
                '<p>Out: City A (illness)</p><p>Doubtful: None</p><p>Predicted XI: Other</p>'
                '<p>Out: City L (suspended)</p><p>Doubtful: None</p><p>Predicted XI: A; B,C,D,E; F,G; H,I,J; K</p>')
        def ingest(page):
            report = parse_lineup(Article(page), players, match.kickoff)
            save_report("press:7:Sports Mole", dict(report, publisher="Sports Mole"), match, players)
        ingest(html)
        ingest(html.replace("City L (suspended)", "unknown"))
        self.assertEqual(Injury.objects.get().player, players[-1])
        self.assertEqual(Injury.objects.get().kind, "suspension")
        ingest(html.replace("City L (suspended)", "None"))
        self.assertFalse(Injury.objects.exists())

    @patch.object(espn, "get")
    def test_espn_daily_import_and_failure(self, get):
        now = timezone.now()
        roles = "G CD-L CD-R LB RB AM LM RM F AM-L AM-R SUB".split()
        def lineup(team, offset):
            rows = [dict(athlete=dict(id=str(i + offset), displayName=f"Name {i}"),
                         position=dict(abbreviation=role), starter=role != "SUB", jersey=str(i))
                    for i, role in enumerate(roles, 1)]
            return dict(team={"id": team}, formation="4-2-3-1", roster=rows)
        city, rival = lineup("382", 0), lineup("9", 100)
        athletes = [dict(r["athlete"], position={"abbreviation": "M"}) for r in city["roster"]]
        competition = dict(date=now.isoformat(), status={"type": {"name": "STATUS_FULL_TIME", "state": "post"}},
                           competitors=[dict(id="9", homeAway="home", team={"displayName": "Other"}, score="0"),
                                        dict(id="382", homeAway="away", score="1")])
        header = dict(id="8", league={"name": "Cup"}, competitions=[competition])
        summary = dict(header=header, rosters=[city, rival],
                       keyEvents=[dict(id="2", type={"type": "goal"}, scoringPlay=True,
                                       clock={"displayValue": "45+1'"}, fieldPositionY=0),
                                  dict(id="3", type={"type": "substitution"},
                                       participants=[city["roster"][-1], city["roster"][2]])])
        responses = {"eng.1/teams/382/roster": dict(team={"id": "382"}, athletes=athletes),
                     "all/teams/382/schedule?fixture=true": {"events": []},
                     "all/teams/382/schedule?fixture=false": {"events": [dict(header, date=now.isoformat())]},
                     "all/summary?event=8": summary}
        get.side_effect = responses.__getitem__
        self.assertIn("snapshots=2", sync.run("espn"))
        match = Match.objects.get()
        self.assertEqual((match.city_score, match.opponent_score), (1, 0))
        self.assertEqual(match.events[0]["fieldPositionY"], 0)
        self.assertEqual([p["id"] for p in match.events[1]["participants"]], ["12", "3"])
        starters = match.squads.get(side="city").entries
        self.assertEqual(starters.get(grid="2:2").role, "CD-L")
        self.assertEqual(starters.get(grid="5:1").role, "F")
        self.assertEqual(match.squads.get(side="opp").entries.get(role="SUB").player.position, "UN")
        self.assertEqual(Player.objects.filter(in_city_roster=True).count(), 12)
        get.reset_mock()
        self.assertEqual(sync.run("espn", due_only=True), "skip")
        get.assert_not_called()
        self.assertIn("snapshots=0", sync.run("espn"))
        self.assertEqual(get.call_count, 3)
        last = SyncState.objects.get(pk="espn").last_success
        get.side_effect = TimeoutError
        with self.assertRaises(sync.SyncError):
            sync.run("espn")
        self.assertEqual(SyncState.objects.get(pk="espn").last_success, last)
        self.assertEqual(Match.objects.get().events, match.events)

    def test_grid_orientation_matches_pitch(self):
        line = layout("4-2-3-1")
        self.assertLess(line["2:1"]["x"], line["2:4"]["x"])
        self.assertEqual(line["1:1"]["x"], 50)
        self.assertEqual(len(line), 11)

    @patch.object(studio, "read_files")
    def test_local_versions_and_rollback(self, read):
        players = [[f"队员{i}", i, "中场", 100 - s["x"], s["y"]]
                   for i, s in enumerate(layout("4-3-3").values(), 1)]
        data = dict(city=players, opp=[p[:] for p in players], bench={"city": [], "opp": []},
                    formation="4-3-3", opponentFormation="4-3-3", home=False,
                    venue="测试", competition="测试赛", opponentName="对方", matchUrl="",
                    kickoff="2026-01-10T14:00+00:00")
        read.return_value = ([dict(data, result=[1, 3], kickoff="2026-01-01T14:00+00:00")], data)
        sync.run("studio", dry_run=True)
        self.assertFalse(Match.objects.exists())
        self.assertIn("snapshots=4", sync.run("studio"))
        self.assertEqual(sync.run("studio", due_only=True), "skip")
        self.assertIn("snapshots=0", sync.run("studio"))
        self.assertEqual(Match.objects.get(status="finished").city_score, 3)
        city = Squad.objects.get(kind="predicted", side="city")
        self.assertLess(city.entries.get(grid="2:1").x, city.entries.get(grid="2:4").x)
        data["manager"] = "新教练"
        self.assertIn("snapshots=1", sync.run("studio", due_only=True))
        data["city"] = players[:-1]
        data["venue"] = "错误数据"
        with self.assertRaises(sync.SyncError):
            sync.run("studio")
        self.assertFalse(Match.objects.filter(venue="错误数据").exists())
        self.assertEqual(Squad.objects.count(), 5)

    @override_settings(API_FOOTBALL_KEY="test")
    @patch.object(api_football, "HTTPSConnection")
    def test_invalid_upstream_response_is_not_accepted(self, connection):
        response = connection.return_value.getresponse.return_value
        response.status = 200
        response.read.return_value = b'{"errors":{},"results":1,"response":[],"paging":{"total":1}}'
        with self.assertRaises(ValueError):
            api_football.get("fixtures")
        response.status = 429
        with self.assertRaisesRegex(ValueError, "429"):
            api_football.get("fixtures")
        connection.return_value.getresponse.side_effect = TimeoutError
        with self.assertRaises(TimeoutError):
            api_football.get("fixtures")

    @override_settings(API_FOOTBALL_TEAM_ID=50)
    @patch.object(api_football, "get")
    def test_prematch_and_remote_recovery(self, get):
        now = timezone.now()
        kickoff = now + timedelta(minutes=40)
        team = {"id": 50}
        roster = [dict(id=i, name=f"Test {i}", position="Midfielder", number=i)
                  for i in range(1, 14)]
        match = dict(fixture=dict(id=10, date=kickoff.isoformat(), status={"short": "NS"},
                                  venue={"name": "Test"}),
                     league={"name": "Cup"}, teams={"home": team, "away": {"id": 8, "name": "Other"}},
                     goals={"home": None, "away": None})
        rows = [{"player": dict(id=i, number=i, pos="M", grid=grid)}
                for i, grid in enumerate(layout("4-3-3"), 1)]
        responses = {"players/squads": [{"team": team, "players": roster}],
                     "fixtures/lineups": [],
                     "injuries": [{"team": team, "player": dict(id=13, reason="Illness", type="Questionable")}]}
        get.side_effect = lambda path, **kw: ([match] if "next" in kw else []) if path == "fixtures" else responses[path]
        source = api_football.SOURCE
        sync.run(source)
        self.assertFalse(Squad.objects.exists())
        self.assertEqual(Player.objects.filter(in_city_roster=True).count(), 13)
        self.assertTrue(Injury.objects.get().doubtful)
        self.assertEqual(sync.next_check(source, kickoff - timedelta(minutes=61)),
                         min(sync.next_check("no-matches", kickoff - timedelta(minutes=61)),
                             kickoff - timedelta(hours=1)))
        responses["fixtures/lineups"] = [dict(team=team, formation="4-3-3", startXI=rows, substitutes=[])]
        sync.run(source)
        self.assertEqual(Squad.objects.get().entries.count(), 11)
        last = SyncState.objects.get(pk=source).last_success
        rows.pop()
        roster[0]["name"] = "bad data"
        with self.assertRaises(sync.SyncError):
            sync.run(source)
        self.assertEqual(SyncState.objects.get(pk=source).last_success, last)
        self.assertEqual(Player.objects.get(external_id="1").name_en, "Test 1")
        self.assertEqual(Squad.objects.get().entries.count(), 11)
