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
        result = media.collect(self.match, fetch_feed=lambda url: RSS)
        self.assertEqual(len(result["articles"]), 1)
        self.assertEqual(result["failed_sources"], 0)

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
