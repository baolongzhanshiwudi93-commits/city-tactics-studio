"""仅供自动测试使用，避免向本机开发账号授予额外建库权限。"""
from .settings import *  # noqa: F403

DATABASES = {"default": {"ENGINE": "django.db.backends.sqlite3", "NAME": ":memory:"}}
