#!/usr/bin/env bash
# 雇主雷達：在 Ubuntu 22.04 / 24.04 一次安裝全部服務，並設定開機自動啟動。
# 用法：bash ~/employer-radar/database/deploy/ubuntu/setup.sh
# 需要 sudo 權限。重複執行也安全：已完成的步驟會略過。
set -euo pipefail

BASE="${BASE:-$HOME/employer-radar}"
REPO="$BASE/database"
DB_NAME="data"
REPO_URL="https://github.com/hxywchxuvanessai/database.git"
mkdir -p "$BASE"
cd "$BASE"

say() { printf '\n\033[1;34m==> %s\033[0m\n' "$1"; }

say "[1/8] 檢查 sudo 權限"
if ! sudo -v; then
    echo "這個帳號沒有 sudo 權限，無法安裝 PostgreSQL 等套件。"
    exit 1
fi

say "[2/8] 安裝系統套件（PostgreSQL、編譯工具、Python）"
sudo apt-get update -q
sudo DEBIAN_FRONTEND=noninteractive apt-get install -y -q \
    git curl unzip xz-utils ca-certificates \
    postgresql libpq-dev libasio-dev cmake g++ \
    python3 python3-venv python3-pip
sudo systemctl enable --now postgresql 2>/dev/null || sudo service postgresql start

say "[3/8] 下載或更新專案"
if [ -d "$REPO/.git" ]; then
    git -C "$REPO" pull --ff-only
else
    git clone --depth 1 "$REPO_URL" "$REPO"
fi

say "[4/8] 建立資料庫並匯入資料（第一次約 3 到 10 分鐘）"
if [ ! -f "$BASE/.pgpass_set" ]; then
    while true; do
        read -rsp "請設定資料庫使用者 postgres 的新密碼（輸入時不會顯示）：" PGPW; echo
        read -rsp "再輸入一次：" PGPW2; echo
        [ -n "$PGPW" ] && [ "$PGPW" = "$PGPW2" ] && break
        echo "兩次不一致或是空白，請重新輸入。"
    done
    printf -v PGPW_SQL '%s' "${PGPW//\'/\'\'}"
    sudo -u postgres psql -q -c "ALTER USER postgres PASSWORD '$PGPW_SQL';"
    touch "$BASE/.pgpass_set"
else
    read -rsp "請輸入之前設定的資料庫密碼：" PGPW; echo
fi
export PGPASSWORD="$PGPW" PGHOST=127.0.0.1 PGUSER=postgres

if psql -d postgres -tAc "SELECT 1 FROM pg_database WHERE datname='$DB_NAME'" | grep -q 1 \
   && psql -d "$DB_NAME" -tAc "SELECT count(*) > 0 FROM business_registrations" 2>/dev/null | grep -q t; then
    echo "資料庫 $DB_NAME 已經有資料，略過匯入。"
else
    psql -d postgres -tAc "SELECT 1 FROM pg_database WHERE datname='$DB_NAME'" | grep -q 1 \
        || psql -d postgres -q -c "CREATE DATABASE $DB_NAME"
    WORK=$(mktemp -d)
    unzip -q -o "$REPO/data/raw/BGMOPEN1.zip" -d "$WORK"
    W="$REPO/worksafe_csv檔"
    C="$REPO/data/clean/penalties"
    psql -d "$DB_NAME" -v ON_ERROR_STOP=1 -q <<EOF
\i $REPO/sql/sql/01_create_tables.sql
\copy gender_equality_violations ("主管機關","公告日期","處分日期","處分字號","事業單位名稱或負責人","違法法規法條","違反法規內容","罰鍰金額","備註說明") FROM '$W/違反性別平等工作法單位.csv' WITH (FORMAT csv, HEADER true, ENCODING 'UTF8')
\copy labor_standards_violations ("主管機關","公告日期","處分日期","處分字號","事業單位名稱或負責人","違法法規法條","違反法規內容","罰鍰金額","備註說明") FROM '$W/違反勞動基準法單位.csv' WITH (FORMAT csv, HEADER true, ENCODING 'UTF8')
\copy labor_standards_new ("項次","事業單位名稱","違反法令條款","違反法規內容","處分書文號","處分日期","罰鍰金額","備註") FROM '$W/違反勞動基準法單位＿新.csv' WITH (FORMAT csv, HEADER true, ENCODING 'UTF8')
\copy employment_service_violations ("主管機關","公告日期","處分日期","處分字號","事業單位名稱或負責人","違法法規法條","違反法規內容","備註說明") FROM '$W/違反就業服務法單位.csv' WITH (FORMAT csv, HEADER true, ENCODING 'UTF8')
\copy employment_promotion_violations ("主管機關","公告日期","處分日期","處分字號","事業單位名稱或負責人","違法法規法條","違反法規內容","備註說明") FROM '$C/違反就業促進法單位.csv' WITH (FORMAT csv, HEADER true, ENCODING 'UTF8')
\copy occupational_safety_violations ("主管機關","公告日期","處分日期","處分字號","事業單位名稱或負責人","違法法規法條","違反法規內容","罰鍰金額","職業災害之罹災人數","職業災害之發生日期","職業災害之發生地點","備註說明") FROM '$W/違反職安法單位.csv' WITH (FORMAT csv, HEADER true, ENCODING 'UTF8')
\copy occupational_accident_insurance_violations ("主管機關","公告日期","處分日期","處分字號","事業單位名稱或負責人","違法法規法條","違反法規內容","處分金額或滯納金","備註說明") FROM '$W/違反職災法單位.csv' WITH (FORMAT csv, HEADER true, ENCODING 'UTF8')
\copy business_registrations (business_address,tax_id,head_office_tax_id,business_name,capital_amount,establishment_date,organization_type,uses_uniform_invoice,industry_code,industry_name,industry_code_1,industry_name_1,industry_code_2,industry_name_2,industry_code_3,industry_name_3) FROM '$WORK/BGMOPEN1.csv' WITH (FORMAT csv, HEADER true, ENCODING 'UTF8')
EOF
    rm -rf "$WORK"
fi
psql -d "$DB_NAME" -q -f "$REPO/sql/04_map_penalties_view.sql"
psql -d "$DB_NAME" -f "$REPO/sql/02_verify_counts.sql"
echo "上面 TOTAL 應該是 1909114。"

say "[5/8] 編譯 C++ 地圖後端（Crow）"
if [ ! -d "$BASE/deps/install" ]; then
    rm -rf "$BASE/deps/crow"
    git clone -q --depth 1 --branch v1.2.0 https://github.com/CrowCpp/Crow.git "$BASE/deps/crow"
    cmake -S "$BASE/deps/crow" -B "$BASE/deps/crow/build" -DCROW_BUILD_EXAMPLES=OFF -DCROW_BUILD_TESTS=OFF \
          -DCMAKE_INSTALL_PREFIX="$BASE/deps/install" >/dev/null
    cmake --install "$BASE/deps/crow/build" >/dev/null
fi
cmake -S "$REPO/backend" -B "$REPO/backend/build" -DCMAKE_BUILD_TYPE=Release \
      -DCMAKE_PREFIX_PATH="$BASE/deps/install" >/dev/null
cmake --build "$REPO/backend/build" -j"$(nproc)"

say "[6/8] 安裝 AI 服務"
cd "$REPO/ai-service"
[ -x .venv/bin/python ] || python3 -m venv .venv
.venv/bin/pip install -q --upgrade pip
.venv/bin/pip install -q -r requirements.txt
if [ ! -f .env ]; then
    cp .env.example .env
    sed -i "s|^DB_HOST=.*|DB_HOST=127.0.0.1|" .env
    python3 - "$PGPW" <<'PY'
import sys, pathlib
p = pathlib.Path(".env"); pw = sys.argv[1]
p.write_text("\n".join(("DB_PASSWORD=" + pw) if l.startswith("DB_PASSWORD=") else l
                       for l in p.read_text().splitlines()) + "\n")
PY
fi
chmod 600 .env

say "[7/8] 安裝 Node.js 並建置網頁"
if ! "$BASE/node/bin/node" --version >/dev/null 2>&1; then
    ARCH=$(uname -m); [ "$ARCH" = "x86_64" ] && ARCH=x64; [ "$ARCH" = "aarch64" ] && ARCH=arm64
    NODE_TAR=$(curl -fsSL https://nodejs.org/dist/latest-v24.x/SHASUMS256.txt | grep -o "node-v[0-9.]*-linux-$ARCH.tar.xz" | head -1)
    curl -fsSL "https://nodejs.org/dist/latest-v24.x/$NODE_TAR" -o /tmp/node.tar.xz
    rm -rf "$BASE/node" && mkdir "$BASE/node"
    tar -xJf /tmp/node.tar.xz -C "$BASE/node" --strip-components=1 && rm /tmp/node.tar.xz
fi
export PATH="$BASE/node/bin:$PATH"
cd "$REPO/worksafe-app"
npm ci --no-audit --no-fund
npm run build:web

say "[8/8] 設定開機自動啟動（systemd）"
ME="$(id -un)"
sudo tee /etc/systemd/system/employer-radar-map.service >/dev/null <<UNIT
[Unit]
Description=雇主雷達 地圖後端 (8080)
After=network.target postgresql.service

[Service]
User=$ME
WorkingDirectory=$REPO/backend
EnvironmentFile=$REPO/ai-service/.env
Environment=PGHOST=127.0.0.1 PGUSER=postgres PGDATABASE=$DB_NAME
ExecStart=/bin/bash -c 'PGPASSWORD="\$\${DB_PASSWORD}" exec ./build/employer_radar_api'
Restart=on-failure
RestartSec=5

[Install]
WantedBy=multi-user.target
UNIT
sudo tee /etc/systemd/system/employer-radar-ai.service >/dev/null <<UNIT
[Unit]
Description=雇主雷達 AI 服務 (8000)
After=network.target postgresql.service

[Service]
User=$ME
WorkingDirectory=$REPO/ai-service
ExecStart=$REPO/ai-service/.venv/bin/python -m uvicorn main:app --host 127.0.0.1 --port 8000
Restart=on-failure
RestartSec=5

[Install]
WantedBy=multi-user.target
UNIT
sudo tee /etc/systemd/system/employer-radar-web.service >/dev/null <<UNIT
[Unit]
Description=雇主雷達 網站 (8765)
After=network.target employer-radar-map.service employer-radar-ai.service

[Service]
User=$ME
WorkingDirectory=$REPO/worksafe-app
Environment=WORKSAFE_HOST=127.0.0.1 WORKSAFE_PORT=8765
ExecStart=$BASE/node/bin/node scripts/serve-integrated.mjs
Restart=on-failure
RestartSec=5

[Install]
WantedBy=multi-user.target
UNIT
if command -v systemctl >/dev/null && [ -d /run/systemd/system ]; then
    sudo systemctl daemon-reload
    sudo systemctl enable employer-radar-map employer-radar-ai employer-radar-web >/dev/null
    sudo systemctl restart employer-radar-map employer-radar-ai employer-radar-web
    sleep 3
    for s in map ai web; do
        printf '%-6s %s\n' "$s" "$(systemctl is-active employer-radar-$s)"
    done
else
    echo "這台機器沒有 systemd，無法設定開機自動啟動；服務設定檔已寫在 /etc/systemd/system/。"
fi

cat <<MSG

全部安裝完成，三個服務已設定成開機自動啟動。
還差兩件事：
1. 地圖點位檔：從你的電腦把 company-locations.json 傳到
   $REPO/backend/static/company-locations.json
2. AI 金鑰：nano $REPO/ai-service/.env
   在 OPENAI_API_KEY= 後面貼上金鑰，Ctrl+O、Enter 存檔，Ctrl+X 離開，
   再執行：sudo systemctl restart employer-radar-ai
MSG
