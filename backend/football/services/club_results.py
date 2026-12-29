"""ESPN 不可用时，仅从曼城官网补齐已知赛程的空比分。"""
from datetime import datetime, timedelta
from html.parser import HTMLParser

from django.db import transaction
from django.utils import timezone

from football.models import Match
from .feeds import fetch

RESULTS = "https://www.mancity.com/results/mens"


class Results(HTMLParser):
    def __init__(self):
        super().__init__()
        self.matches = []
        self.teams = None

    def handle_starttag(self, tag, attrs):
        attr = dict(attrs)
        classes = (attr.get("class") or "").split()
        label = attr.get("aria-label") or ""
        if tag == "li" and "fixtures-list-item" in classes:
            self.teams = label.split(" versus ")
            self.scores = {}
            self.stamp = None
        elif self.teams and tag == "time" and "fixture-header__competition-time" in classes:
            try:
                self.stamp = datetime.fromisoformat(attr.get("datetime") or "")
            except ValueError:
                self.stamp = None
        elif self.teams and "fixture-body__score-goals" in classes:
            team, _, goals = label.rpartition(" score is ")
            if team in self.teams and goals.isdecimal() and len(goals) <= 2:
                self.scores[team] = int(goals)

    def handle_endtag(self, tag):
        if tag != "li" or not self.teams:
            return
        teams, self.teams = self.teams, None
        if (len(teams) != 2 or "Manchester City" not in teams or len(self.scores) != 2
                or not self.stamp or timezone.is_naive(self.stamp)):
            return
        home = teams[0] == "Manchester City"
        rival = teams[1 if home else 0]
        self.matches.append((self.stamp, home, rival, self.scores["Manchester City"], self.scores[rival]))


def supplement():
    now = timezone.now()
    pending = Match.objects.filter(source="espn", status__in=["scheduled", "live"],
                                   kickoff__range=(now-timedelta(days=7), now-timedelta(minutes=135)),
                                   city_score__isnull=True, opponent_score__isnull=True)
    if not pending.exists():
        return 0
    page = Results()
    page.feed(fetch(RESULTS))
    if not page.matches:
        raise ValueError("官网赛果结构未识别")
    # 官网有时显示终场时刻。只用于比对，不用作开球时间。
    with transaction.atomic():
        games = list(pending.select_for_update())
        matches = [(game, row) for game in games for row in page.matches
                   if game.is_home == row[1] and game.opponent_en.casefold() == row[2].casefold()
                   and abs(game.kickoff-row[0]) <= timedelta(hours=4)]
        count = 0
        for game, row in matches:
            if sum(g == game or r == row for g, r in matches) != 1:
                continue
            game.status, game.source_url = Match.Status.FINISHED, RESULTS
            game.city_score, game.opponent_score = row[3:]
            game.data_fetched_at = None
            game.save(update_fields=["status", "source_url", "city_score", "opponent_score",
                                     "data_fetched_at", "updated_at"])
            count += 1
        return count
