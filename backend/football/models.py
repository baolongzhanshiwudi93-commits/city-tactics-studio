"""球场坐标按本队视角保存，0 到 100 表示球场宽、高的百分比。"""
from django.conf import settings
from django.core.exceptions import ValidationError
from django.core.validators import RegexValidator
from django.db import models
from django.db.models import F, Q
from django.utils import timezone


def validate_slots(slots):
    """模板包含门将在内的 11 个位置，替补不占位置。"""
    if not isinstance(slots, list) or len(slots) != 11:
        raise ValidationError("阵型模板需要 11 个位置。")
    for slot in slots:
        if not isinstance(slot, dict) or not isinstance(slot.get("role"), str) or not slot["role"].strip():
            raise ValidationError("每个位置都需要角色名称。")
        for axis in ("x", "y"):
            value = slot.get(axis)
            if type(value) not in (int, float) or not 0 <= value <= 100:
                raise ValidationError("位置坐标必须在 0 到 100 之间。")
    if len({(s["x"], s["y"]) for s in slots}) != 11:
        raise ValidationError("阵型模板的位置不可重叠。")


class Player(models.Model):
    """以来源和外部编号识别球员，允许同名、转会和换号。"""
    class Position(models.TextChoices):
        GK = "GK", "门将"
        DF = "DF", "后卫"
        MF = "MF", "中场"
        FW = "FW", "前锋"
        UNKNOWN = "UN", "位置未公布"

    source = models.SlugField(max_length=32, db_index=False)
    external_id = models.CharField(max_length=80)
    name_zh = models.CharField(max_length=100, blank=True, db_index=True)
    name_en = models.CharField(max_length=120, blank=True, db_index=True)
    number = models.PositiveSmallIntegerField(null=True, blank=True)
    position = models.CharField(max_length=2, choices=Position, db_index=True, default=Position.UNKNOWN)
    photo_url = models.URLField(max_length=500, blank=True)
    nationality = models.CharField(max_length=80, blank=True)
    in_city_roster = models.BooleanField(default=False, db_index=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        constraints = [
            models.UniqueConstraint(fields=["source", "external_id"], name="player_source_id"),
            models.CheckConstraint(condition=~Q(name_zh="", name_en=""), name="player_has_name"),
        ]

    def __str__(self):
        return self.name_zh or self.name_en


class Formation(models.Model):
    """通用阵型只保存站位，不绑定具体球员。"""
    code = models.CharField(max_length=24, unique=True)
    name_zh = models.CharField(max_length=80, blank=True)
    name_en = models.CharField(max_length=100, blank=True)
    slots = models.JSONField(validators=[validate_slots])

    def __str__(self):
        return self.code


class Match(models.Model):
    """比分统一以曼城、对手排序，主客场单独记录。"""
    class Status(models.TextChoices):
        SCHEDULED = "scheduled", "未开赛"
        LIVE = "live", "进行中"
        FINISHED = "finished", "已结束"
        POSTPONED = "postponed", "延期"
        CANCELLED = "cancelled", "取消"

    source = models.SlugField(max_length=32, db_index=False)
    external_id = models.CharField(max_length=80)
    kickoff = models.DateTimeField(db_index=True)
    competition = models.CharField(max_length=120)
    competition_en = models.CharField(max_length=120, blank=True)
    opponent_zh = models.CharField(max_length=100, blank=True)
    opponent_en = models.CharField(max_length=120, blank=True)
    is_home = models.BooleanField()
    venue = models.CharField(max_length=160, blank=True)
    status = models.CharField(max_length=16, choices=Status, default=Status.SCHEDULED)
    city_score = models.PositiveSmallIntegerField(null=True, blank=True)
    opponent_score = models.PositiveSmallIntegerField(null=True, blank=True)
    events = models.JSONField(default=list, blank=True)
    statistics = models.JSONField(default=dict, blank=True)
    data_fetched_at = models.DateTimeField(null=True, blank=True)
    source_url = models.URLField(max_length=500, blank=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        indexes = [models.Index(fields=["status", "kickoff"])]
        constraints = [
            models.UniqueConstraint(fields=["source", "external_id"], name="match_source_id"),
            models.CheckConstraint(condition=~Q(opponent_zh="", opponent_en=""), name="match_has_rival"),
            models.CheckConstraint(
                condition=Q(city_score__isnull=False, opponent_score__isnull=False)
                | (Q(city_score__isnull=True, opponent_score__isnull=True) & ~Q(status="finished")),
                name="match_complete_score",
            ),
        ]


class Squad(models.Model):
    """同场比赛的双方可分别保留多版预测和正式名单。"""
    class Side(models.TextChoices):
        CITY = "city", "曼城"
        OPPONENT = "opp", "对手"

    class Kind(models.TextChoices):
        PREDICTED = "predicted", "赛前预测"
        OFFICIAL = "official", "正式名单"

    match = models.ForeignKey(Match, on_delete=models.CASCADE, related_name="squads")
    side = models.CharField(max_length=4, choices=Side)
    kind = models.CharField(max_length=12, choices=Kind)
    revision = models.PositiveIntegerField(default=1)
    formation = models.ForeignKey(Formation, on_delete=models.PROTECT, related_name="squads")
    manager = models.CharField(max_length=120, blank=True)
    fingerprint = models.CharField(max_length=64, blank=True)
    captured_at = models.DateTimeField(default=timezone.now)
    source_url = models.URLField(max_length=500, blank=True)
    players = models.ManyToManyField(Player, through="SquadPlayer", related_name="squads")

    class Meta:
        indexes = [models.Index(fields=["side", "kind", "-captured_at"])]
        constraints = [
            models.UniqueConstraint(fields=["match", "side", "kind", "revision"], name="squad_version"),
            models.CheckConstraint(condition=Q(revision__gte=1), name="squad_positive_version"),
        ]


class SquadPlayer(models.Model):
    """号码、角色与站位属于这次快照；grid 为数据源的行:列。"""
    squad = models.ForeignKey(Squad, on_delete=models.CASCADE, related_name="entries")
    player = models.ForeignKey(Player, on_delete=models.PROTECT, related_name="appearances")
    number = models.PositiveSmallIntegerField(null=True, blank=True)
    role = models.CharField(max_length=48)
    is_starter = models.BooleanField()
    grid = models.CharField(
        max_length=8, null=True, blank=True,
        validators=[RegexValidator(r"\A[1-9]\d?:[1-9]\d?\Z", "请使用行:列，如 2:3。")],
    )
    x = models.DecimalField(max_digits=5, decimal_places=2, null=True, blank=True)
    y = models.DecimalField(max_digits=5, decimal_places=2, null=True, blank=True)

    class Meta:
        constraints = [
            models.UniqueConstraint(fields=["squad", "player"], name="squad_one_player"),
            models.UniqueConstraint(fields=["squad", "grid"], name="squad_one_grid"),
            models.CheckConstraint(
                condition=Q(is_starter=False, x__isnull=True, y__isnull=True, grid__isnull=True)
                | Q(is_starter=True, x__isnull=False, y__isnull=False,
                    x__range=(0, 100), y__range=(0, 100)),
                name="squad_pitch_coordinates",
            ),
        ]


class Injury(models.Model):
    """伤停记录按球员和来源事件编号去重，未知复出日留空。"""
    class Kind(models.TextChoices):
        INJURY = "injury", "受伤"
        SUSPENSION = "suspension", "停赛"
        ILLNESS = "illness", "生病"

    player = models.ForeignKey(Player, on_delete=models.CASCADE, related_name="injuries")
    match = models.ForeignKey(Match, on_delete=models.CASCADE, related_name="absences",
                              null=True, blank=True)
    doubtful = models.BooleanField(default=False)
    source = models.SlugField(max_length=32, db_index=False)
    external_id = models.CharField(max_length=100)
    kind = models.CharField(max_length=12, choices=Kind)
    reason_zh = models.CharField(max_length=200, blank=True)
    reason_en = models.CharField(max_length=200, blank=True)
    started_on = models.DateField(null=True, blank=True)
    expected_return = models.DateField(null=True, blank=True)
    ended_on = models.DateField(null=True, blank=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        indexes = [models.Index(fields=["ended_on", "started_on"])]
        constraints = [
            models.UniqueConstraint(fields=["player", "source", "external_id"], name="injury_event"),
            models.CheckConstraint(condition=Q(started_on__isnull=False) | Q(match__isnull=False),
                                   name="injury_date_or_match"),
            models.CheckConstraint(condition=Q(ended_on__gte=F("started_on")), name="injury_dates"),
            models.CheckConstraint(condition=Q(expected_return__gte=F("started_on")), name="injury_eta"),
        ]


class TacticsBoard(models.Model):
    """推演数据独立保存；关联快照删除后仍保留用户的战术板。"""
    owner = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="boards")
    squad = models.ForeignKey(Squad, on_delete=models.SET_NULL, null=True, blank=True, related_name="boards")
    title = models.CharField(max_length=120)
    schema_version = models.PositiveSmallIntegerField(default=1)
    data = models.JSONField(default=dict)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        indexes = [models.Index(fields=["owner", "-updated_at"])]


class SyncState(models.Model):
    """各来源独立记录最近成功时间与下一轮检查时间，重启后可续跑。"""
    source = models.SlugField(primary_key=True, max_length=32)
    last_success = models.DateTimeField(null=True)
    next_check = models.DateTimeField(null=True)
    file_digest = models.CharField(max_length=64, blank=True)
    last_error = models.CharField(max_length=120, blank=True)


class FeedSnapshot(models.Model):
    """每个公开数据源独立保留最近一次可用结果，媒体按比赛分开。"""
    key = models.CharField(primary_key=True, max_length=128)
    data = models.JSONField()
    checked_at = models.DateTimeField(auto_now=True)
