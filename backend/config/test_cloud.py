"""在已构建的前端上验证同域路由和静态资源。"""
import re

from django.conf import settings
from django.test import SimpleTestCase, override_settings
from unittest import skipUnless


@skipUnless(settings.SERVE_STUDIO, "仅在同源构建中验证")
@override_settings(ALLOWED_HOSTS=["testserver"])
class StudioRoutes(SimpleTestCase):
    def test_deep_links_assets_and_api(self):
        for route in ("/", "/replays", "/status"):
            response = self.client.get(route, secure=True)
            self.assertEqual(response.status_code, 200)
            html = b"".join(response.streaming_content).decode()
            self.assertIn('id="app"', html)
        assets = re.findall(r'(?:src|href)="(/assets/[^"]+)"', html)
        self.assertGreaterEqual(len(assets), 2)
        for asset in assets:
            with self.subTest(asset=asset):
                self.assertEqual(self.client.get(asset, secure=True).status_code, 200)
        self.assertEqual(self.client.get("/api/not-found/", secure=True).status_code, 404)
        self.assertEqual(self.client.get("/live/", secure=True).json(), {"ready": True})
