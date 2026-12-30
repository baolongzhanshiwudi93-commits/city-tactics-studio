"""赛后权威媒体评论：公开 RSS 只存标题/摘要/时间/链接，不转载全文。

结果按比赛存入 FeedSnapshot(key=media:<external_id>)，无需新表与 migration。
抓取由 feeds.refresh 在现有云端同步里调用，失败保留旧快照。
标题/摘要在云端同步时机器翻译为中文并缓存进快照（title_zh/summary_zh），
原文与链接保留；翻译失败不阻塞抓取，下一轮同步自动重试未译条目。
"""
import json
import os
import re
import xml.etree.ElementTree as ET
from datetime import timedelta
from email.utils import parsedate_to_datetime
from html import unescape
from urllib.parse import quote

from django.utils import timezone

from football.models import FeedSnapshot, Match
from . import espn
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


CJK = re.compile(r"[一-鿿]")


def _valid_zh(text, original):
    """译文须含中文且不是接口的额度警告/原文回显，才算翻译成功。"""
    text = clean(text, 600)
    if not text or not CJK.search(text):
        return None
    if "MYMEMORY WARNING" in text.upper() or text == original:
        return None
    return text


def translate_text(text, fetch_text=None):
    """免费机器翻译英→中，无付费 API、无密钥。双通道任一成功即可。

    1) MyMemory 免费接口（可选环境变量 MYMEMORY_EMAIL 提升免费额度）；
    2) Google Translate 免费端点兜底。
    全部失败返回 None，调用方保留原文并在下一轮同步重试。
    """
    text = (text or "").strip()
    if not text or CJK.search(text):
        return None
    fetch_text = fetch_text or (lambda url: fetch(url, {
        "User-Agent": "CityTacticsStudio/1.0 (+https://city-tactics-studio.vercel.app/)"}))
    email = os.environ.get("MYMEMORY_EMAIL", "").strip()
    urls = [
        "https://api.mymemory.translated.net/get?q=" + quote(text)
        + "&langpair=en%7Czh-CN" + (("&de=" + quote(email)) if email else ""),
        "https://translate.googleapis.com/translate_a/single?client=gtx"
        "&sl=en&tl=zh-CN&dt=t&q=" + quote(text),
    ]
    for url in urls:
        try:
            raw = fetch_text(url)
            if "mymemory" in url:
                data = json.loads(raw)
                if str(data.get("responseStatus")) != "200":
                    continue
                result = _valid_zh((data.get("responseData") or {}).get("translatedText"), text)
            else:
                parts = json.loads(raw)[0] or []
                result = _valid_zh("".join(p[0] for p in parts if p and p[0]), text)
            if result:
                return result
        except Exception:
            continue
    return None


def translate_articles(articles, translator=None):
    """给缺译文的条目补 title_zh/summary_zh；已有译文不重复翻译（省额度）。"""
    translator = translator or translate_text
    for article in articles:
        if not article.get("title_zh") and article.get("title"):
            zh = translator(article["title"])
            if zh:
                article["title_zh"] = zh
        if not article.get("summary_zh") and article.get("summary"):
            zh = translator(article["summary"])
            if zh:
                article["summary_zh"] = zh
    return articles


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


def espn_article(match, fetch_summary=None):
    """ESPN 每场 summary 自带赛后战报 article，历史场次同样可取（2026-12-30 实测最近10场全有）。

    这是旧比赛回溯源：RSS 滚动淘汰后，战报仍按 external_id 精确对应本场。
    只存标题、截断摘要、发布时间与原文链接；发布时间须在开球后 3 天内，
    避免把赛前预览或无关文章冒充赛后评论。无战报返回 None。
    """
    fetch_summary = fetch_summary or (lambda fid: espn.get(espn.SUMMARY + fid))
    article = (fetch_summary(match.external_id) or {}).get("article") or {}
    title = clean(article.get("headline"), 200)
    link = ((article.get("links") or {}).get("web") or {}).get("href") or ""
    if link.startswith("http://"):
        link = "https://" + link[len("http://"):]
    if not title or not link.startswith("https://"):
        return None
    published = None
    raw = article.get("published") or ""
    try:
        from datetime import datetime
        published = datetime.fromisoformat(raw.replace("Z", "+00:00"))
    except ValueError:
        published = None
    if published is not None:
        if timezone.is_naive(published):
            published = timezone.make_aware(published, timezone.utc)
        if not match.kickoff <= published <= match.kickoff + timedelta(days=3):
            return None
    return {"source": "ESPN", "title": title,
            "summary": clean(article.get("description"), 240),
            "url": link,
            "published": published.isoformat() if published else None}


def collect(match, fetch_feed=None, fetch_summary=None):
    """抓全部 feed 并匹配本场，再合并 ESPN 本场战报；单源失败不影响其他源，全部失败抛错保留旧数据。"""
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
    try:
        report = espn_article(match, fetch_summary)
        if report:
            articles.append(report)
    except Exception:
        errors += 1
    if errors == len(FEEDS) + 1:
        raise ValueError("all media feeds failed")
    seen, unique = set(), []
    for article in sorted(articles, key=lambda a: a["published"] or "", reverse=True):
        if article["url"] not in seen:
            seen.add(article["url"])
            unique.append(article)
    return {"articles": unique[:12], "failed_sources": errors}


def refresh_media(now=None):
    """完赛后 3 天内、每场最多每 3 小时补抓一次；融入 feeds.refresh 的 due 节奏。

    另对最近 10 场中 media 为空的旧比赛限量回溯（每轮 ≤2 场，靠 ESPN 本场战报），
    补到评论后不再重复抓；仍为空的每 3 小时最多重试一次，避免限流。
    """
    now = now or timezone.now()
    messages = []
    recent = list(Match.objects.filter(source="espn", status="finished",
                                       kickoff__lte=now - timedelta(hours=2),
                                       kickoff__gte=now - timedelta(days=3)).order_by("-kickoff"))
    seen = {m.pk for m in recent}
    backfill = []
    for match in Match.objects.filter(source="espn", status="finished",
                                      kickoff__lte=now - timedelta(hours=2)).order_by("-kickoff")[:10]:
        if match.pk in seen or len(backfill) >= 2:
            continue
        row = FeedSnapshot.objects.filter(pk=f"media:{match.external_id}").first()
        if row and row.data.get("articles"):
            # 已补到评论但还没中文译文的旧比赛，限频重试翻译（须有原文链接才算真实条目）
            articles = row.data["articles"]
            if any(a.get("url") and not a.get("title_zh") for a in articles) \
                    and row.checked_at <= now - timedelta(hours=3):
                backfill.append(match)
            continue
        if row and row.checked_at > now - timedelta(hours=3):
            continue  # 刚试过仍为空，限频重试
        backfill.append(match)
    for match in recent + backfill:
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
        elif old:  # 复用旧快照里已译好的译文，避免重复消耗免费额度
            known = {a.get("url"): a for a in old.data.get("articles", [])}
            for article in value["articles"]:
                prev = known.get(article.get("url")) or {}
                for field in ("title_zh", "summary_zh"):
                    if prev.get(field) and not article.get(field):
                        article[field] = prev[field]
        translate_articles(value["articles"])  # 失败保留原文，下一轮再试
        FeedSnapshot.objects.update_or_create(pk=key, defaults={"data": value})
        messages.append(f"{key}: ok {len(value['articles'])}")
    return messages


def media_for(match):
    row = FeedSnapshot.objects.filter(pk=f"media:{match.external_id}").first()
    if not row:
        return {"articles": [], "checked_at": None}
    return {"articles": row.data.get("articles", []), "checked_at": row.checked_at}
