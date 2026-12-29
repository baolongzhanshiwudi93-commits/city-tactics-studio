"""通过实际会话和表单令牌验证个人战术库的读写边界。"""
from django.test import Client, TestCase, override_settings


@override_settings(ALLOW_SIGNUP=True)
class AccountTests(TestCase):
    def setUp(self):
        self.browser = Client(enforce_csrf_checks=True)
        self.account = "/api/account/"
        self.boards = "/api/tactics-boards/"
        self.password = "Example-Board-2048!"

    def register(self, name):
        token = self.browser.get(self.account).json()["csrf"]
        result = self.browser.post(self.account, {
            "action": "register", "username": name,
            "password1": self.password, "password2": self.password,
        }, HTTP_X_CSRFTOKEN=token)
        self.assertEqual(result.json()["username"], name)
        return result.json()["csrf"]

    def test_private_round_trip(self):
        self.assertEqual(self.browser.post(self.account, {"action": "register"}).status_code, 403)
        token = self.register("coach-a")
        payload = {"title": "边路", "data": {"phase": "build"}}
        response = self.browser.post(self.boards, payload, content_type="application/json",
                                     HTTP_X_CSRFTOKEN=token)
        self.assertEqual(response.status_code, 201)
        detail = f"{self.boards}{response.json()['id']}/"
        logged_out = self.browser.post(self.account, {"action": "logout"}, HTTP_X_CSRFTOKEN=token)
        self.assertIsNone(logged_out.json()["username"])
        self.assertEqual(self.browser.get(detail).status_code, 403)
        other = self.register("coach-b")
        self.assertEqual(self.browser.get(self.boards).json()["count"], 0)
        self.assertEqual(self.browser.delete(detail, HTTP_X_CSRFTOKEN=other).status_code, 404)
        self.browser = Client(enforce_csrf_checks=True)
        token = self.browser.get(self.account).json()["csrf"]
        session = self.browser.post(self.account, {
            "action": "login", "username": "coach-a", "password": self.password,
        }, HTTP_X_CSRFTOKEN=token)
        self.assertEqual(self.browser.get(detail).json()["data"], payload["data"])
        self.assertEqual(self.browser.delete(detail).status_code, 403)
        self.assertEqual(self.browser.delete(detail, HTTP_X_CSRFTOKEN=session.json()["csrf"]).status_code, 204)
        self.assertEqual(self.browser.get(detail).status_code, 404)

    @override_settings(ALLOW_SIGNUP=False)
    def test_closed_registration(self):
        session = self.browser.get(self.account).json()
        self.assertFalse(session["signup"])
        self.assertEqual(self.browser.post(self.account, {"action": "register"},
                                          HTTP_X_CSRFTOKEN=session["csrf"]).status_code, 400)
