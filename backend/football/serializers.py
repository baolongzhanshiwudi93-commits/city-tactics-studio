"""面向战术板的数据格式，个人存档不接受客户端指定归属。"""
import json

from rest_framework import serializers

from .models import Injury, Match, Player, Squad, SquadPlayer, TacticsBoard


class PlayerSerializer(serializers.ModelSerializer):
    class Meta:
        model = Player
        fields = ("id", "source", "external_id", "name_zh", "name_en", "number", "position",
                  "photo_url", "nationality", "in_city_roster")


class MatchSerializer(serializers.ModelSerializer):
    class Meta:
        model = Match
        fields = ("id", "source", "external_id", "kickoff", "competition", "competition_en",
                  "opponent_zh", "opponent_en", "is_home", "venue", "status", "city_score",
                  "opponent_score")


class ReplayMatchSerializer(MatchSerializer):
    class Meta:
        model = Match
        fields = (*MatchSerializer.Meta.fields, "events", "statistics", "source_url", "data_fetched_at")


class EntrySerializer(serializers.ModelSerializer):
    player = PlayerSerializer(read_only=True)
    x = serializers.FloatField(read_only=True)
    y = serializers.FloatField(read_only=True)

    class Meta:
        model = SquadPlayer
        fields = ("player", "number", "role", "is_starter", "grid", "x", "y")


class SquadSerializer(serializers.ModelSerializer):
    match = MatchSerializer(read_only=True)
    formation = serializers.CharField(source="formation.code", read_only=True)
    entries = EntrySerializer(many=True, read_only=True)

    class Meta:
        model = Squad
        fields = ("id", "match", "side", "kind", "revision", "formation", "manager",
                  "captured_at", "entries")


class InjurySerializer(serializers.ModelSerializer):
    player = PlayerSerializer(read_only=True)

    class Meta:
        model = Injury
        fields = ("id", "player", "source", "match", "kind", "doubtful", "reason_zh",
                  "reason_en", "started_on", "expected_return", "updated_at")


class BoardSerializer(serializers.ModelSerializer):
    squad = serializers.PrimaryKeyRelatedField(
        queryset=Squad.objects.exclude(match__source="demo"), allow_null=True, required=False,
    )
    schema_version = serializers.IntegerField(min_value=1, max_value=2, default=1)

    class Meta:
        model = TacticsBoard
        fields = ("id", "title", "squad", "schema_version", "data", "created_at", "updated_at")
        extra_kwargs = {"data": {"required": True}}

    def validate_data(self, value):
        if not isinstance(value, dict):
            raise serializers.ValidationError("战术板数据必须是 JSON 对象。")
        if len(json.dumps(value, ensure_ascii=False, separators=(",", ":")).encode("utf-8")) > 200_000:
            raise serializers.ValidationError("战术超过 200 KB，请导出 JSON 在本机保留完整方案。")
        return value

    def validate(self, attrs):
        data = attrs["data"]
        if attrs["schema_version"] == 1:
            if data.get("v") == 2:
                raise serializers.ValidationError({"data": "工作台方案需要版本 2。"})
            return attrs
        # 旧客户端不理解工作台的六阶段文档。
        phases = {"BUILD_UP", "PROGRESSION", "FINAL_THIRD", "TRANSITION_ATTACK", "TRANSITION_DEFENSE", "OOP_LOW"}
        squad, drawings = data.get("homeSquad"), data.get("drawings")
        tactics = data.get("sixPhaseTactics")
        if (data.get("v") != 2 or not isinstance(squad, list) or len(squad) != 11
                or not all(isinstance(p, dict) and isinstance(p.get("id"), str) for p in squad)
                or len({p["id"] for p in squad}) != 11
                or not isinstance(tactics, dict) or not phases.issubset(tactics)
                or not isinstance(drawings, list)):
            raise serializers.ValidationError({"data": "工作台阵容或阶段数据不完整。"})
        for item in drawings:
            if (not isinstance(item, dict) or not isinstance(item.get("id"), str)
                    or item.get("scope") not in (*phases, "lineup")
                    or not isinstance(item.get("points"), list) or not item["points"]
                    or not all(isinstance(p, dict) and all(type(p.get(k)) in (float, int)
                               and 0 <= p[k] <= 100 for k in ("x", "y")) for p in item["points"])):
                raise serializers.ValidationError({"data": "图形坐标或阶段无效。"})
        return attrs
