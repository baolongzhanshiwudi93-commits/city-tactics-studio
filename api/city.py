"""Vercel 仅转发 API 和探活请求；网页由静态目录提供。"""
import os
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "backend"))
os.environ["CITY_PRODUCTION"] = "true"
os.environ["CITY_SERVE_STUDIO"] = "false"
os.environ.setdefault("CITY_ALLOW_SIGNUP", "true")
os.environ.setdefault("CORS_ALLOWED_ORIGINS", "")

# 仅信任本次部署的具体域名，预览环境不自动信任正式域名。
hosts = [os.getenv("VERCEL_URL"), os.getenv("VERCEL_BRANCH_URL")]
if os.getenv("VERCEL_ENV") == "production":
    hosts.append(os.getenv("VERCEL_PROJECT_PRODUCTION_URL"))
hosts = list(dict.fromkeys(host for host in hosts if host))
os.environ.setdefault("DJANGO_ALLOWED_HOSTS", ",".join(hosts))
os.environ.setdefault("DJANGO_CSRF_TRUSTED_ORIGINS", ",".join(f"https://{host}" for host in hosts))

from config.wsgi import application as app
