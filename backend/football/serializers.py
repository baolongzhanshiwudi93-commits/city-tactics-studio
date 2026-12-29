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
    schema_version = serializers.IntegerField(min_value=1, max_value=1, default=1)

    class Meta:
        model = TacticsBoard
        fields = ("id", "title", "squad", "schema_version", "data", "created_at", "updated_at")
        extra_kwargs = {"data": {"required": True}}

    def validate_data(self, value):
        if not isinstance(value, dict):
            raise serializers.ValidationError("战术板数据必须是 JSON 对象。")
        if len(json.dumps(value, ensure_ascii=False).encode("utf-8")) > 200_000:
            raise serializers.ValidationError("战术数据过大。")
        return value
