"""媒体评论 RSS 解析/匹配/去重/失败保留测试，不依赖外网。"""
from datetime import timedelta

from django.test import TestCase
from django.utils import timezone

from football.models import FeedSnapshot, Match
from football.services import media

RSS = """<?xml version="1.0"?><rss version="2.0"><channel>
<item><title>Everton 0-0 Manchester City: report</title>
<link>https://example.com/a</link>
<description>&lt;p&gt;City were held at Everton in a goalless draw.&lt;/p&gt;</description>
<pubDate>Wed, 30 Dec 2026 06:00:00 GMT</pubDate></item>
<item><title>Everton 0-0 Manchester City: report</title>
<link>https://example.com/a</link><description>dup</description>
<pubDate>Wed, 30 Dec 2026 06:00:00 GMT</pubDate></item>
<item><title>Arsenal win again</title><link>https://example.com/b</link>
<description>No City here.</description>
<pubDate>Wed, 30 Dec 2026 06:00:00 GMT</pubDate></item>
<item><title>Old Everton v Man City preview</title>
<link>https://example.com/c</link><description>preview</description>
<pubDate>Mon, 21 Dec 2026 06:00:00 GMT</pubDate></item>
</channel></rss>"""


class MediaTests(TestCase):
    def setUp(self):
        self.match = Match.objects.create(
            source="espn", external_id="1", competition="Premier League",
            opponent_en="Everton", opponent_zh="埃弗顿", is_home=False,
            status="finished", city_score=0, opponent_score=0,
            kickoff=timezone.make_aware(timezone.datetime(2026, 12, 30, 4, 15)))

    def test_parse_and_match(self):
        articles = media.parse_rss(RSS, "BBC Sport")
        self.assertEqual(len(articles), 4)
        self.assertNotIn("<p>", articles[0]["summary"])
        matched = [a for a in articles if media.matches_article(a, self.match)]
        self.assertEqual(len(matched), 2)  # 同链接两条，旧预览被时间窗排除

    def test_collect_dedupes(self):
        result = media.collect(self.match, fetch_feed=lambda url: RSS,
                               fetch_summary=lambda fid: {})
        self.assertEqual(len(result["articles"]), 1)
        self.assertEqual(result["failed_sources"], 0)

    def test_espn_article_backfill_parse_and_window(self):
        summary = {"article": {
            "headline": "Haaland streak ends as Man City held by Everton",
            "description": "<p>A lackluster Manchester City drew 0-0 at Everton.</p>",
            "published": "2026-12-30T06:00:00Z",
            "links": {"web": {"href": "http://www.espn.com/soccer/report/_/gameId/1"}}}}
        article = media.espn_article(self.match, fetch_summary=lambda fid: summary)
        self.assertEqual(article["source"], "ESPN")
        self.assertTrue(article["url"].startswith("https://"))
        self.assertNotIn("<p>", article["summary"])
        # 赛前发布的文章不冒充赛后评论
        summary["article"]["published"] = "2026-12-28T06:00:00Z"
        self.assertIsNone(media.espn_article(self.match, fetch_summary=lambda fid: summary))
        # collect 合并战报并与 RSS 去重
        summary["article"]["published"] = "2026-12-30T06:00:00Z"
        result = media.collect(self.match, fetch_feed=lambda url: RSS,
                               fetch_summary=lambda fid: summary)
        self.assertEqual(len(result["articles"]), 2)

    def test_backfill_old_matches_limited_and_skips_filled(self):
        base = self.match.kickoff
        olds = []
        for i in range(4):  # 4 场 3 天前的旧比赛
            olds.append(Match.objects.create(
                source="espn", external_id=f"old{i}", competition="Premier League",
                opponent_en="Arsenal", opponent_zh="阿森纳", is_home=True,
                status="finished", city_score=2, opponent_score=2,
                kickoff=base - timedelta(days=10 + i)))
        # 最新旧场已补到评论，应跳过
        FeedSnapshot.objects.create(pk=f"media:{olds[0].external_id}",
                                    data={"articles": [{"title": "done"}]})
        calls = []
        original = media.collect
        media.collect = lambda match: calls.append(match.external_id) or {"articles": [{"title": "x"}], "failed_sources": 0}
        original_translate = media.translate_articles
        media.translate_articles = lambda articles: articles
        try:
            media.refresh_media(base + timedelta(hours=5))
        finally:
            media.collect = original
            media.translate_articles = original_translate
        backfilled = [c for c in calls if c.startswith("old")]
        self.assertEqual(len(backfilled), 2)  # 每轮限量 2 场
        self.assertNotIn(olds[0].external_id, backfilled)
        self.assertEqual(FeedSnapshot.objects.get(
            pk=f"media:{backfilled[0]}").data["articles"][0]["title"], "x")

    def test_all_feeds_fail_keeps_old_snapshot(self):
        FeedSnapshot.objects.create(pk="media:1", data={"articles": [{"title": "old"}]})
        old = FeedSnapshot.objects.get(pk="media:1")
        FeedSnapshot.objects.filter(pk="media:1").update(
            checked_at=timezone.now() - timedelta(days=1))
        original = media.collect
        media.collect = lambda match: (_ for _ in ()).throw(ValueError("down"))
        try:
            messages = media.refresh_media(self.match.kickoff + timedelta(hours=5))
        finally:
            media.collect = original
        self.assertTrue(any("ValueError" in m for m in messages))
        self.assertEqual(FeedSnapshot.objects.get(pk="media:1").data["articles"][0]["title"], "old")
        self.assertEqual(old.data["articles"][0]["title"], "old")

    def test_translate_text_free_providers_and_fallback(self):
        import json as jsonlib
        # MyMemory 成功
        ok = lambda url: jsonlib.dumps(
            {"responseStatus": 200, "responseData": {"translatedText": "曼城被埃弗顿逼平"}})
        self.assertEqual(media.translate_text("City held by Everton", ok), "曼城被埃弗顿逼平")
        # MyMemory 额度警告不算译文，落到 Google 兜底
        def quota_then_google(url):
            if "mymemory" in url:
                return jsonlib.dumps({"responseStatus": 429, "responseData": {
                    "translatedText": "MYMEMORY WARNING: YOU USED ALL AVAILABLE FREE TRANSLATIONS"}})
            return jsonlib.dumps([[["哈兰德进球荒终结", "Haaland streak ends"]]])
        self.assertEqual(media.translate_text("Haaland streak ends", quota_then_google),
                         "哈兰德进球荒终结")
        # 双通道全失败返回 None，保留原文
        self.assertIsNone(media.translate_text(
            "City held", lambda url: (_ for _ in ()).throw(OSError("down"))))
        # 已是中文不翻译
        self.assertIsNone(media.translate_text("曼城战平埃弗顿", ok))

    def test_translate_articles_skips_existing(self):
        calls = []
        articles = [{"title": "A", "summary": "B", "title_zh": "已有译文"},
                    {"title": "C", "summary": ""}]
        media.translate_articles(articles, translator=lambda t: calls.append(t) or f"译{t}")
        self.assertEqual(calls, ["B", "C"])  # 已有 title_zh 不重复消耗额度
        self.assertEqual(articles[0]["summary_zh"], "译B")
        self.assertEqual(articles[1]["title_zh"], "译C")
