"""Instagram 错误透传：只记录 Meta code/subcode/message，绝不记录令牌。"""
import io
import json
import os
from unittest.mock import patch
from urllib.error import HTTPError

from django.test import SimpleTestCase

from .services.feeds import InstagramError, instagram

ENV = {"IG_BUSINESS_ID": "1234567890", "IG_ACCESS_TOKEN": "secret-token-value"}


def http_error(payload, code=400):
    return HTTPError("https://graph.facebook.com/v25.0/1234567890", code, "Bad Request",
                     {}, io.BytesIO(json.dumps(payload).encode()))


class InstagramErrorTests(SimpleTestCase):
    def test_meta_error_body_is_passed_through(self):
        payload = {"error": {"message": "(#10) Application does not have permission",
                             "type": "OAuthException", "code": 10, "error_subcode": 200}}
        with patch.dict(os.environ, ENV), \
                patch("football.services.feeds.fetch", side_effect=http_error(payload)):
            with self.assertRaises(InstagramError) as caught:
                instagram("someplayer")
        self.assertEqual(caught.exception.code, 10)
        self.assertEqual(caught.exception.subcode, 200)
        self.assertIn("meta:10/200:", caught.exception.detail)
        self.assertIn("does not have permission", caught.exception.detail)
        self.assertNotIn("secret-token-value", caught.exception.detail)

    def test_error_in_200_payload_is_passed_through(self):
        payload = {"error": {"message": "Invalid OAuth access token", "code": 190,
                             "error_subcode": 463}}
        with patch.dict(os.environ, ENV), \
                patch("football.services.feeds.fetch", return_value=json.dumps(payload)):
            with self.assertRaises(InstagramError) as caught:
                instagram("someplayer")
        self.assertEqual(caught.exception.detail,
                         "meta:190/463:Invalid OAuth access token")

    def test_unparsable_error_body_falls_back_to_http_code(self):
        bad = HTTPError("https://graph.facebook.com/", 500, "Server Error", {},
                        io.BytesIO(b"not json"))
        with patch.dict(os.environ, ENV), \
                patch("football.services.feeds.fetch", side_effect=bad):
            with self.assertRaises(InstagramError) as caught:
                instagram("someplayer")
        self.assertEqual(caught.exception.detail, "meta:500/?:http error")

    def test_long_strings_in_message_are_redacted_and_truncated(self):
        error = InstagramError(10, 200, "token " + "A" * 80 + " leaked\n" + "x" * 200)
        self.assertIn("<redacted>", error.detail)
        self.assertNotIn("A" * 40, error.detail)
        self.assertLessEqual(len(error.detail), 120)

    def test_invalid_user_id_is_skipped_not_failed(self):
        # handle 正确但账号非专业/创作者时 Meta 报 110/2207013，跳过保留快照。
        payload = {"error": {"message": "Invalid user id", "code": 110,
                             "error_subcode": 2207013}}
        with patch.dict(os.environ, ENV), \
                patch("football.services.feeds.fetch", side_effect=http_error(payload)):
            self.assertIsNone(instagram("marcusbettinelli"))

    def test_missing_media_is_skipped_not_keyerror(self):
        for payload in ({"business_discovery": {}},
                        {"business_discovery": {"media": {"data": []}}},
                        {"business_discovery": {"media": {"data": [{"permalink": "x"}]}}}):
            with patch.dict(os.environ, ENV), \
                    patch("football.services.feeds.fetch", return_value=json.dumps(payload)):
                self.assertIsNone(instagram("r.aitnouri"))

    def test_latest_post_image_is_returned(self):
        payload = {"business_discovery": {"media": {"data": [{
            "permalink": "https://www.instagram.com/p/ABC123/",
            "timestamp": "2026-12-31T10:00:00+0000", "caption": "hi",
            "like_count": 5, "media_type": "VIDEO",
            "media_url": "https://cdn.example/video.mp4",
            "thumbnail_url": "https://cdn.example/cover.jpg"}]}}}
        with patch.dict(os.environ, ENV), \
                patch("football.services.feeds.fetch", return_value=json.dumps(payload)):
            post = instagram("someplayer")
        self.assertEqual(post["image"], "https://cdn.example/cover.jpg")

    def test_pinned_old_post_does_not_shadow_newer_post(self):
        # 置顶旧帖排第一时，应按 timestamp 选更新的帖子。
        def item(code, ts):
            return {"permalink": f"https://www.instagram.com/p/{code}/", "timestamp": ts,
                    "caption": code, "like_count": 1, "media_type": "IMAGE",
                    "media_url": "https://cdn.example/x.jpg"}
        payload = {"business_discovery": {"media": {"data": [
            item("OLD123", "2026-10-07T11:41:00+0000"),
            item("NEW456", "2026-12-30T10:00:00+0000")]}}}
        with patch.dict(os.environ, ENV), \
                patch("football.services.feeds.fetch", return_value=json.dumps(payload)) as fetch:
            post = instagram("maxalleyne")
        self.assertIn("NEW456", post["url"])
        self.assertEqual(post["v"], 2)
        self.assertIn("media.limit%285%29", fetch.call_args[0][0])
