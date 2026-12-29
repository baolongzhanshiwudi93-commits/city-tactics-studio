# 从项目根目录构建同源版本，镜像中不带本机配置。
FROM node:22-bookworm-slim AS ui
WORKDIR /ui
COPY frontend/package*.json ./
RUN npm ci
COPY frontend/ ./
RUN npm run build

FROM python:3.13-slim
WORKDIR /app/backend
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 CITY_PRODUCTION=true CITY_SERVE_STUDIO=true
COPY backend/requirements-cloud.txt ./
RUN pip install --no-cache-dir -r requirements-cloud.txt
COPY backend/ ./
COPY --from=ui /ui/dist /app/frontend/dist
USER 65534
CMD ["sh","-ec","python manage.py migrate --noinput; exec gunicorn config.wsgi:application --bind 0.0.0.0:${PORT:-8000} --workers 1 --threads 4 --timeout 90 --access-logfile - --error-logfile -"]
