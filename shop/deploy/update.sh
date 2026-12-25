#!/usr/bin/env bash
# Обновление с проверкой и откатом. Запуск: sudo deploy/update.sh
set -euo pipefail
APP=/srv/polki/app; cd "$APP/shop"; as() { sudo -u polki "$@"; }
OLD=$(as git rev-parse HEAD); PORT=$(grep -E '^PORT=' .env | cut -d= -f2 || true); PORT=${PORT:-8080}; DATA=$(grep -E '^DATA_DIR=' .env | cut -d= -f2)
as npm run -s backup; COPY=$(ls -t "$DATA"/backups/*-manual*.db | head -1)
as git pull --ff-only; as npm ci --omit=dev; as npm test
systemctl restart polki
for _ in $(seq 20); do sleep 1; curl -fsS "http://127.0.0.1:$PORT/health" >/dev/null && { echo "Обновлено: $(as git log -1 --format='%h %s')"; exit 0; }; done
echo "Новая версия не отвечает, возвращаю прежнюю"; systemctl stop polki; as git reset --hard "$OLD"; as npm ci --omit=dev; as npm run -s restore -- "$(basename "$COPY")" || true; systemctl start polki; exit 1
