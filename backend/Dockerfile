# 在独立构建层安装 MySQL 驱动和服务进程。
FROM python:3.13-slim AS builder
COPY --from=ghcr.io/astral-sh/uv:0.9.30 /uv /usr/local/bin/uv
WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends build-essential pkg-config default-libmysqlclient-dev
COPY pyproject.toml uv.lock ./
RUN uv sync --frozen --no-dev --no-install-project && uv pip install 'gunicorn>=23,<27'

FROM python:3.13-slim
WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends libmariadb3 && rm -rf /var/lib/apt/lists/*
COPY --from=builder /app/.venv /app/.venv
COPY config/ config/
COPY football/ football/
COPY manage.py ./
ENV PATH="/app/.venv/bin:$PATH" PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 CITY_PRODUCTION=true
USER 65534
CMD ["sh","-c","exec gunicorn config.wsgi:application --bind 0.0.0.0:${PORT:-8000} --workers 2 --access-logfile - --error-logfile -"]
