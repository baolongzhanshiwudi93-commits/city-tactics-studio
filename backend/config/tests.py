"""无需新建测试库，覆盖连通性接口与跨域限制。"""
from unittest.mock import patch

from django.db import OperationalError
from django.test import SimpleTestCase, override_settings


@override_settings(CORS_ALLOWED_ORIGINS=["http://127.0.0.1:5173"])
class HealthTests(SimpleTestCase):
    @patch("config.health.connection")
    def test_ready(self, database):
        database.vendor = "postgresql"
        cursor = database.cursor.return_value.__enter__.return_value
        cursor.fetchone.return_value = (1,)
        origin = "http://127.0.0.1:5173"
        response = self.client.get("/api/health/", HTTP_ORIGIN=origin)
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json(), {"database": True, "database_engine": "postgresql"})
        self.assertEqual(response["Access-Control-Allow-Origin"], origin)

    @patch("config.health.connection")
    def test_database_down(self, database):
        database.vendor = "postgresql"
        database.cursor.side_effect = OperationalError("private diagnostics")
        response = self.client.get("/api/health/", HTTP_ORIGIN="https://example.org")
        self.assertEqual(response.status_code, 503)
        self.assertEqual(response.json(), {"database": False, "database_engine": "postgresql"})
        self.assertNotIn("Access-Control-Allow-Origin", response)
