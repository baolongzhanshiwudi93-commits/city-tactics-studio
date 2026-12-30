"""赛后权威媒体评论：公开 RSS 只存标题/摘要/时间/链接，不转载全文。

结果按比赛存入 FeedSnapshot(key=media:<external_id>)，无需新表与 migration。
抓取由 feeds.refresh 在现有云端同步里调用，失败保留旧快照。
"""
import re
import xml.etree.ElementTree as ET
from datetime import timedelta
from email.utils import parsedate_to_datetime
from html import unescape

from django.utils import timezone

from football.models import FeedSnapshot, Match
from .feeds import fetch, normalize

# 2026-12-30 实测可达且含曼城赛后报道的公开 feed。
FEEDS = {
    "BBC Sport": "https://feeds.bbci.co.uk/sport/football/teams/manchester-city/rss.xml",
    "The Guardian": "https://www.theguardian.com/football/manchestercity/rss",
    "Sky Sports": "https://www.skysports.com/rss/11095",
    "ESPN": "https://www.espn.com/espn/rss/soccer/news",
}
ALIASES = {"tottenhamhotspur": ["spurs"], "manchesterunited": ["manutd", "manunited"],
           "wolverhamptonwanderers": ["wolves"], "nottinghamforest": ["nottmforest"],
           "brightonhovealbion": ["brighton"], "newcastleunited": ["newcastle"]}
CITY_WORDS = ("manchestercity", "mancity")


def clean(text, limit):
    text = unescape(re.sub(r"<[^>]+>", " ", text or ""))
    return " ".join(text.split())[:limit]


def parse_rss(xml_text, source):
    """解析 RSS item，只保留标题、截断摘要、发布时间与原文链接。"""
    root = ET.fromstring(xml_text)
    items = []
    for node in root.iter("item"):
        title = clean(node.findtext("title"), 200)
        link = (node.findtext("link") or "").strip()
        if not title or not link.startswith("https://"):
            continue
        published = None
        raw_date = node.findtext("pubDate") or ""
        try:
            published = parsedate_to_datetime(raw_date)
        except (TypeError, ValueError):
            published = None
        if published is not None and timezone.is_naive(published):
            published = timezone.make_aware(published, timezone.utc)
        items.append({"source": source, "title": title,
                      "summary": clean(node.findtext("description"), 240),
                      "url": link,
                      "published": published.isoformat() if published else None})
    return items


def opponent_words(match):
    rival = normalize(match.opponent_en)
    words = {rival, re.sub(r"(united|city|hotspur|fc)$", "", rival)}
    words.update(ALIASES.get(rival, []))
    return {w for w in words if len(w) >= 4}


def matches_article(article, match):
    """标题/摘要须同时提到曼城与对手，且发布时间在开球后 3 天内。"""
    text = normalize(article["title"] + " " + article["summary"])
    if not any(word in text for word in CITY_WORDS):
        return False
    if not any(word in text for word in opponent_words(match)):
        return False
    if article["published"]:
        from datetime import datetime
        published = datetime.fromisoformat(article["published"])
        if not match.kickoff <= published <= match.kickoff + timedelta(days=3):
            return False
    return True


def collect(match, fetch_feed=None):
    """抓全部 feed 并匹配本场；单源失败不影响其他源，全部失败抛错保留旧数据。"""
    fetch_feed = fetch_feed or (lambda url: fetch(url, {
        "User-Agent": "CityTacticsStudio/1.0 (+https://city-tactics-studio.vercel.app/)",
        "Accept": "application/rss+xml, application/xml, text/xml"}))
    articles, errors = [], 0
    for source, url in FEEDS.items():
        try:
            articles.extend(a for a in parse_rss(fetch_feed(url), source)
                            if matches_article(a, match))
        except Exception:
            errors += 1
    if errors == len(FEEDS):
        raise ValueError("all media feeds failed")
    seen, unique = set(), []
    for article in sorted(articles, key=lambda a: a["published"] or "", reverse=True):
        if article["url"] not in seen:
            seen.add(article["url"])
            unique.append(article)
    return {"articles": unique[:12], "failed_sources": errors}


def refresh_media(now=None):
    """完赛后 3 天内、每场最多每 3 小时补抓一次；融入 feeds.refresh 的 due 节奏。"""
    now = now or timezone.now()
    messages = []
    recent = Match.objects.filter(source="espn", status="finished",
                                  kickoff__lte=now - timedelta(hours=2),
                                  kickoff__gte=now - timedelta(days=3)).order_by("-kickoff")
    for match in recent:
        key = f"media:{match.external_id}"
        if FeedSnapshot.objects.filter(pk=key, checked_at__gt=now - timedelta(hours=3)).exists():
            continue
        try:
            value = collect(match)
        except Exception as error:  # 保留旧快照，不编造评论
            messages.append(f"{key}: {type(error).__name__}")
            continue
        old = FeedSnapshot.objects.filter(pk=key).first()
        if old and len(old.data.get("articles", [])) > len(value["articles"]):
            value = old.data  # feed 滚动淘汰旧文时不让已抓评论变少
        FeedSnapshot.objects.update_or_create(pk=key, defaults={"data": value})
        messages.append(f"{key}: ok {len(value['articles'])}")
    return messages


def media_for(match):
    row = FeedSnapshot.objects.filter(pk=f"media:{match.external_id}").first()
    if not row:
        return {"articles": [], "checked_at": None}
    return {"articles": row.data.get("articles", []), "checked_at": row.checked_at}
