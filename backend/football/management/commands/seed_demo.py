"""用虚构队员验证阵型、首发和替补，避免混入真实数据源。"""
from datetime import datetime, timezone

from django.core.management.base import BaseCommand
from django.db import transaction

from football.models import Formation, Injury, Match, Player, Squad, SquadPlayer


# 从门将到中锋，每行按本队视角排列。
ROWS = [
    ("GK", [("门将", 50, 92)]),
    ("DF", [("左后卫", 13, 75), ("左中卫", 37, 80), ("右中卫", 63, 80), ("右后卫", 87, 75)]),
    ("MF", [("左后腰", 37, 61), ("右后腰", 63, 61)]),
    ("MF", [("左前卫", 16, 41), ("前腰", 50, 37), ("右前卫", 84, 41)]),
    ("FW", [("中锋", 50, 18)]),
]


class Command(BaseCommand):
    help = "导入一场虚构比赛的 4-2-3-1 示范阵容，可重复运行。"

    def add_arguments(self, parser):
        parser.add_argument("--dry-run", action="store_true", help="执行全部写入后回滚。")

    @transaction.atomic
    def handle(self, *args, **options):
        slots = [
            {"role": role, "x": x, "y": y, "grid": f"{row}:{col}", "position": position}
            for row, (position, line) in enumerate(ROWS, 1)
            for col, (role, x, y) in enumerate(line, 1)
        ]
        formation, _ = Formation.objects.get_or_create(
            code="4-2-3-1", defaults={"slots": slots, "name_zh": "双后腰", "name_en": "Double pivot"},
        )
        formation.full_clean()
        kickoff = datetime(2024, 1, 6, 15, tzinfo=timezone.utc)
        match, _ = Match.objects.get_or_create(
            source="demo", external_id="fixture-1",
            defaults={"competition": "示例赛", "opponent_zh": "示例联队", "opponent_en": "Demo United",
                      "is_home": True, "kickoff": kickoff, "status": Match.Status.FINISHED,
                      "city_score": 2, "opponent_score": 1},
        )
        squad, _ = Squad.objects.get_or_create(
            match=match, side=Squad.Side.CITY, kind=Squad.Kind.OFFICIAL, revision=1,
            defaults={"formation": formation, "captured_at": kickoff},
        )
        for number, slot in enumerate([*slots, {"position": "GK", "role": "门将"},
                                      {"position": "FW", "role": "中锋"}], 1):
            player = self.player(number, slot["position"])
            SquadPlayer.objects.get_or_create(
                squad=squad, player=player,
                defaults={"number": number, "is_starter": "grid" in slot, "role": slot["role"],
                          "grid": slot.get("grid"), "x": slot.get("x"), "y": slot.get("y")},
            )
        Injury.objects.get_or_create(
            player=self.player(14, "DF"), source="demo", external_id="absence-1",
            defaults={"kind": Injury.Kind.SUSPENSION, "reason_zh": "示例停赛",
                      "started_on": kickoff.date(), "ended_on": kickoff.date()},
        )
        starters = squad.entries.filter(is_starter=True).count()
        bench = squad.entries.filter(is_starter=False).count()
        if options["dry_run"]:
            transaction.set_rollback(True)
        self.stdout.write(f"demo: {starters} starters, {bench} substitutes, dry_run={options['dry_run']}")

    @staticmethod
    def player(number, position):
        return Player.objects.get_or_create(
            source="demo", external_id=str(number),
            defaults={"name_zh": f"示例球员{number}", "name_en": f"Demo Player {number}",
                      "number": number, "position": position},
        )[0]
