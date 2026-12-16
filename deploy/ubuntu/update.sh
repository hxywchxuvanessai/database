#!/usr/bin/env bash
# 雇主雷達：從 GitHub 拉最新版本，重新建置後重新啟動三個服務。
# 用法：bash ~/employer-radar/database/deploy/ubuntu/update.sh
set -euo pipefail
BASE="${BASE:-$HOME/employer-radar}"
REPO="$BASE/database"
export PATH="$BASE/node/bin:$PATH"

echo "==> 下載最新版本"
git -C "$REPO" pull --ff-only
echo "==> 重新編譯地圖後端"
cmake --build "$REPO/backend/build" -j"$(nproc)"
echo "==> 更新 AI 服務套件"
"$REPO/ai-service/.venv/bin/pip" install -q -r "$REPO/ai-service/requirements.txt"
echo "==> 重新建置網站"
cd "$REPO/worksafe-app"
npm ci --no-audit --no-fund
npm run build:web
echo "==> 重新啟動服務"
sudo systemctl restart employer-radar-map employer-radar-ai employer-radar-web
sleep 3
for s in map ai web; do printf '%-6s %s\n' "$s" "$(systemctl is-active employer-radar-$s)"; done
