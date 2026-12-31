"""低频公开资料同步。每个来源独立失败，页面请求不访问第三方。"""
import json
import os
import re
import unicodedata
from datetime import datetime, timedelta
from html.parser import HTMLParser
from http.client import HTTPException
from urllib.parse import urlencode, urljoin, urlsplit
from urllib.error import HTTPError
from urllib.request import Request, urlopen

from django.db import transaction
from django.utils import timezone

from football.models import FeedSnapshot, Injury, Match, Player, SyncState
from .lineups import layout
from .predictions import predict_upcoming

SOURCES = {
    "Sports Mole": "https://www.sportsmole.co.uk/football/man-city/",
    "The Stats Zone": "https://www.thestatszone.com/football/english-premier-league",
}


def fetch(url, headers=None):
    identity = {"User-Agent": "CityTacticsStudio/1.0 (+https://city-tactics-studio.vercel.app/)",
                "Accept": "text/html"}
    with urlopen(Request(url, headers=headers or identity), timeout=12) as response:
        raw = response.read(4_000_001)
        if len(raw) > 4_000_000:
            raise ValueError("oversized")
        return raw.decode("utf8")


class Article(HTMLParser):
    def __init__(self, html):
        super().__init__()
        self.links, self.text, self.published = [], [], ""
        self.article_time = ""
        self.paragraph = None
        self.feed(html)
        self.close()

    def handle_starttag(self, tag, attrs):
        attrs = dict(attrs)
        if tag == "p":
            self.paragraph = []
        if tag == "a" and attrs.get("href"):
            self.links.append(attrs["href"])
        if tag == "meta" and attrs.get("property") == "article:published_time":
            self.published = attrs.get("content", "")
        if tag == "time" and attrs.get("data-local-datetime") == "datetime" and not self.article_time:
            self.article_time = attrs.get("datetime", "")

    def handle_data(self, text):
        if self.paragraph is not None:
            self.paragraph.append(text)

    def handle_endtag(self, tag):
        if tag == "p" and self.paragraph is not None:
            self.text.append(" ".join("".join(self.paragraph).split()))
            self.paragraph = None


def normalize(name):
    return re.sub("[^a-z]", "", unicodedata.normalize("NFKD", name.lower()))


def parse_lineup(page, players, kickoff):
    """两个来源按右至左排出每条线；只接受能唯一对应到当期球员的名字。"""
    published = datetime.fromisoformat(page.published or page.article_time)
    if timezone.is_naive(published):
        raise ValueError("missing timezone")
    if not kickoff - timedelta(days=5) <= published < kickoff:
        raise ValueError("date")
    names = {}
    for p in players:
        for name in {p.name_en, p.name_en.split()[-1]}:
            names.setdefault(normalize(name), set()).add(p.external_id)
    # 主客顺序不固定。双方的候选名单中只有曼城应能唯一对应到整个一队。
    matches = []
    for index, text in enumerate(page.text):
        candidate = re.search(r"predicted XI(?: \([\d-]+\))?\s*:\s*([^:<>]{5,220})$", text, re.I)
        if not candidate:
            continue
        rows = [[name.strip() for name in row.split(",")] for row in candidate[1].split(";")]
        if all(len(names.get(normalize(n), ())) == 1 for row in rows for n in row):
            matches.append((index, rows))
    if len(matches) != 1:
        raise ValueError("missing or ambiguous XI")
    index, rows = matches[0]
    code = "-".join(str(len(row)) for row in rows[1:])
    layout(code)
    ids = []
    for row in rows:
        for name in reversed(row):
            ids.append(next(iter(names[normalize(name)])))
    if len(ids) != 11 or len(set(ids)) != 11 or not any(p.external_id == ids[0] and p.position == "GK" for p in players):
        raise ValueError("invalid XI")
    result = {"formation": code, "xi": ids, "published": published.date().isoformat()}
    if index >= 2:
        absences = parse_absences(page.text[index-2:index], players)
        if absences is not None and not any(not r["doubtful"] and r["id"] in ids for r in absences):
            result["absences"] = absences
    return result


def parse_absences(lines, players):
    """仅采纳曼城首发紧邻的两段；空名单必须明确写明 None。"""
    result = []
    for prefix, line in zip(("Out:", "Doubtful:"), lines, strict=True):
        if not line.startswith(prefix):
            return None
        text = line[len(prefix):].strip()
        if text.rstrip(".").lower() == "none":
            continue
        for item in text.split(","):
            pair = re.fullmatch(r"(.+?)\s+\(([^()]{1,200})\)\.?", item.strip())
            if not pair:
                return None
            found = [p for p in players if normalize(p.name_en) == normalize(pair[1])]
            if len(found) != 1 or any(row["id"] == found[0].external_id for row in result):
                return None
            reason = pair[2]
            if re.search("ineligible|cup.tied|personal|international duty", reason, re.I):
                return None
            kind = "suspension" if re.search("ban|suspend|suspension", reason, re.I) else (
                "illness" if re.search("illness|flu|virus", reason, re.I) else "injury")
            result.append({"id": found[0].external_id, "reason": reason, "kind": kind,
                           "doubtful": prefix == "Doubtful:"})
    return result


@transaction.atomic
def save_report(key, value, match, players):
    """报道修订只更新对应比赛，不删除其他来源的伤停或改动个人阵容。"""
    if value.get("publisher") == "Sports Mole" and "absences" in value:
        by_id = {p.external_id: p for p in players}
        current = []
        for row in value["absences"]:
            obj, _ = Injury.objects.update_or_create(
                source="sports-mole", external_id=match.external_id, player=by_id[row["id"]],
                defaults={"match": match, "doubtful": row["doubtful"], "kind": row["kind"],
                          "reason_en": row["reason"]})
            current.append(obj.pk)
        Injury.objects.filter(source="sports-mole", match=match).exclude(pk__in=current).delete()
        predict_upcoming()
    FeedSnapshot.objects.update_or_create(pk=key, defaults={"data": value})


def read_press(match, publisher, players):
    index = SOURCES[publisher]
    rival = normalize(match.opponent_en)
    aliases = {"tottenhamhotspur": "spurs", "manchesterunited": "manutd", "wolverhamptonwanderers": "wolves",
               "nottinghamforest": "nottmforest", "brightonhovealbion": "brighton"}
    opponents = {rival, aliases.get(rival, rival), re.sub("(united|city|hotspur|fc)$", "", rival)}
    for href in Article(fetch(index)).links:
        url = urljoin(index, href)
        parts = urlsplit(url)
        if parts.scheme != "https" or parts.netloc != urlsplit(index).netloc:
            continue
        slug = parts.path.rsplit("/", 1)[-1]
        if not ("predicted-xis" in slug or "preview-team-news-prediction" in slug):
            continue
        pair = normalize(slug.split("-preview")[0].split("-injury")[0])
        if not any(pair == (f"mancityvs{r}" if match.is_home else f"{r}vsmancity") for r in opponents):
            continue
        result = parse_lineup(Article(fetch(url)), players, match.kickoff)
        return {**result, "publisher": publisher, "url": url}
    return None


def ratings():
    html = fetch("https://fm27database.wiki/clubs/man-city/")
    block = re.search(r'id="club-roster-json">(.+?)</script>', html, re.S)
    if not block:
        raise ValueError("FM roster")
    rows = json.loads(block[1])["p"]
    result = {normalize(p["n"]): {"ca": p["ca"], "pa": str(p["pa"])} for p in rows
              if isinstance(p.get("ca"), int) and 0 < p["ca"] <= 200}
    if len(result) < 11:
        raise ValueError("FM incomplete")
    return result


class InstagramError(ValueError):
    """Meta Graph API 错误：只携带 code/subcode/message，绝不携带令牌。"""

    def __init__(self, code, subcode, message):
        self.code, self.subcode = code, subcode
        # message 可能含换行或长串标识，脱敏后再进日志/状态。
        clean = re.sub(r"[A-Za-z0-9_\-]{40,}", "<redacted>", " ".join(str(message).split()))
        self.detail = f"meta:{code}/{subcode}:{clean}"[:120]
        super().__init__(self.detail)


def _meta_error(payload):
    error = payload.get("error") if isinstance(payload, dict) else None
    if not isinstance(error, dict):
        return None
    return InstagramError(error.get("code", "?"), error.get("error_subcode", "?"),
                          error.get("message", "unknown"))


def instagram(handle):
    """仅使用获授权的 Meta Business Discovery，普通账号或无权限时保留快照。"""
    account = os.environ["IG_BUSINESS_ID"]
    if not account.isdecimal() or not re.fullmatch(r"[A-Za-z0-9_.]+", handle):
        raise ValueError("invalid profile")
    fields = "business_discovery.username(%s){media.limit(5){permalink,timestamp,caption,like_count,media_type,media_url,thumbnail_url}}" % handle
    try:
        data = json.loads(fetch(f"https://graph.facebook.com/v25.0/{account}?{urlencode({'fields': fields})}",
                                {"Authorization": "Bearer " + os.environ["IG_ACCESS_TOKEN"]}))
    except HTTPError as http_error:
        # Meta 错误体在响应 JSON 里；只取 code/subcode/message，令牌不在其中也不记录。
        try:
            parsed = _meta_error(json.loads(http_error.read(65536).decode("utf8", "replace")))
        except (ValueError, OSError, HTTPException):
            parsed = None
        # 110/2207013 Invalid user id：handle 正确但账号非专业/创作者，
        # Business Discovery 查不到，跳过保留旧快照，不算同步失败。
        if parsed and parsed.code == 110 and parsed.subcode == 2207013:
            return None
        raise parsed or InstagramError(http_error.code, "?", "http error") from None
    if _meta_error(data):
        raise _meta_error(data)
    # 账号无媒体/字段缺失时容错跳过，不抛 KeyError。
    discovery = data.get("business_discovery") if isinstance(data, dict) else None
    media = discovery.get("media") if isinstance(discovery, dict) else None
    posts = media.get("data") if isinstance(media, dict) else None
    # 置顶帖会排在最前，只取第一条会漏掉新帖：取最近 5 条按时间选最新。
    candidates = [p for p in posts if isinstance(p, dict) and p.get("permalink") and p.get("timestamp")] if isinstance(posts, list) else []
    post = max(candidates, key=lambda p: p["timestamp"], default=None)
    if post is None:
        return None
    if not re.fullmatch(r"https://www\.instagram\.com/(p|reel)/[\w-]+/?", post["permalink"]):
        return None
    stamp = timezone.localtime(datetime.fromisoformat(post["timestamp"]))
    # 图片只接受 https 直链（Meta CDN），视频用 thumbnail_url 封面，缺失时前端不显示图。
    image = post.get("thumbnail_url") or post.get("media_url") or ""
    if not (isinstance(image, str) and image.startswith("https://")):
        image = ""
    return {"handle": handle, "url": post["permalink"], "dateBeijing": stamp.strftime("%Y-%m-%d %H:%M"),
            "summary": post.get("caption", "")[:160], "likes": post.get("like_count"),
            "kind": post.get("media_type", ""), "image": image, "v": 2}


def refresh(*, retry_only=False):
    now = timezone.now()
    # 资料源故障仅额外补查一次，不重拉 ESPN 或反复轮询未发表的文章。
    if retry_only and not SyncState.objects.filter(pk="feeds", next_check__lte=now).exists():
        return []
    messages = []
    failures = []
    instagram_error_detail = [""]

    def update(key, read, age, match=None, stale_if=None):
        snap = FeedSnapshot.objects.filter(pk=key, checked_at__gt=now-age).first()
        if snap is not None and not (stale_if and stale_if(snap.data)):
            return
        try:
            value = read()
            if value and match:
                save_report(key, value, match, players)
            elif value:
                FeedSnapshot.objects.update_or_create(pk=key, defaults={"data": value})
            messages.append(f"{key}: {'ok' if value else 'pending'}")
        except (OSError, HTTPException, ValueError, TypeError, IndexError, KeyError, AttributeError) as error:
            failures.append(key)
            if isinstance(error, InstagramError):
                instagram_error_detail[0] = error.detail
                messages.append(f"{key}: {error.detail}")
            else:
                messages.append(f"{key}: {type(error).__name__}")

    upcoming = Match.objects.filter(source="espn", status="scheduled", kickoff__gt=now,
                                    kickoff__lte=now+timedelta(days=3)).order_by("kickoff")[:2]
    players = list(Player.objects.filter(source="espn", in_city_roster=True))
    for match in upcoming:
        for publisher in SOURCES:
            update(f"press:{match.external_id}:{publisher}", lambda: read_press(match, publisher, players),
                   timedelta(hours=3 if retry_only else 2), match)
    update("ratings", ratings, timedelta(days=7))
    from .opponents import collect as collect_opponents
    # CA 功能上线前的旧快照无 ca_coverage：即使在周更窗口内也强制补抓，避免整周无 CA
    update("opponents", collect_opponents, timedelta(days=7),
           stale_if=lambda data: not (isinstance(data, dict) and data.get("ca_coverage")))
    from .media import refresh_media
    media_messages = refresh_media(now)
    messages.extend(media_messages)
    if any(": " in m and not m.rsplit(": ",1)[-1].startswith("ok") for m in media_messages):
        failures.append("media")
    from .player_stats import refresh_player_stats
    stats_messages = refresh_player_stats(now)
    messages.extend(stats_messages)
    if any(": " in m and not m.rsplit(": ",1)[-1].startswith("ok") for m in stats_messages):
        failures.append("player-stats")
    # 授权状态只记录布尔语义（复用 SyncState，不存任何 env 值），供状态页显示真值。
    authorized = bool(os.getenv("IG_ACCESS_TOKEN") and os.getenv("IG_BUSINESS_ID"))
    if authorized:
        for handle in os.getenv("IG_HANDLES", "").split(","):
            if handle:
                update(f"ins:{handle}", lambda: instagram(handle), timedelta(hours=23),
                       stale_if=lambda data: not (isinstance(data, dict) and data.get("v") == 2))
    else:
        messages.append("ins: not connected")
    instagram_defaults = {"next_check": None, "last_error": (
        instagram_error_detail[0] or "instagram-failure"
        if any(f.startswith("ins:") for f in failures)
        else "" if authorized else "unauthorized")}
    if authorized:
        instagram_defaults["last_success"] = now
    SyncState.objects.update_or_create(pk="instagram", defaults=instagram_defaults)
    state = {"last_error": ", ".join(failures)[:120], "next_check": None}
    if failures and not retry_only:
        state["next_check"] = now + timedelta(hours=2)
    if not failures:
        state["last_success"] = now
    SyncState.objects.update_or_create(pk="feeds", defaults=state)
    return messages
