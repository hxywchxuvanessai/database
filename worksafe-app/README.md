# 雇主雷達 WorkSafe

求職者查詢雇主勞動裁罰紀錄的 App，包含裁罰地圖、避雷指數、AI 白話解讀與 AI Agent 查核。

# Work Safe｜雇主雷達

用 Expo 在手機查看裁罰地圖、避雷指數、裁罰法條及 AI 求職建議。App 與網頁共用同一個整合服務，兩者可查同一批公司和資料。

## 1. 下載與安裝

需要 Git、Node.js 24、Python 3.13、PostgreSQL，以及建置地圖後端所需的 CMake、C++ 工具鏈和 vcpkg。使用 Windows 時，可以用 Visual Studio Build Tools 的 C++ 工作負載。手機安裝支援 Expo SDK 58 的 Expo Go。

```sh
git clone https://github.com/hxywchxuvanessai/database.git
cd database/worksafe-app
npm ci
```

## 2. 啟動資料庫、地圖及 AI

到 database 儲存庫根目錄依整合說明建立 `data` 資料庫、匯入八份 CSV、建立 `penalties_raw` 檢視表，以及產生門牌座標快照。沒有快照時仍可搜尋公司，但地圖無法顯示預先定位的群組與色點。使用相同資料快照可重現相同的地圖覆蓋範圍。[後端整合與資料匯入說明](https://github.com/hxywchxuvanessai/database/blob/main/docs/worksafe-integration.md)

依後端說明啟動 Crow 地圖服務（8080）和 FastAPI（8000）。若用自己的電腦跑 FastAPI，將 `database/ai-service/.env.example` 複製成 `.env`，填入本機 PostgreSQL 密碼與自己的 `OPENAI_API_KEY`，預設模型為 `gpt-5-mini`。已有後端 `.env` 的組員可加入 OpenAI 設定，再重新執行後端啟動腳本。若共用隊友的整合服務，只需使用對方提供的可連線網址。

在 `worksafe-app` 執行下列指令。

```sh
npm run build:web
npm run serve:integrated
```

電腦用瀏覽器開啟 http://127.0.0.1:8765/。這一步可先確認地圖、搜尋和 AI 均能連到後端。

## 3. 在手機開啟 App

1. 讓手機和開發電腦連到同一個可信任的區域網路。Windows 可用 `ipconfig` 查看電腦 Wi-Fi 的 IPv4 位址。以下的 `192.168.1.25` 請換成你電腦的實際 IP。
2. 在 `worksafe-app` 將 `.env.example` 複製成 `.env`，填入同一個 IP 和整合服務的 8765 連接埠。

```dotenv
EXPO_PUBLIC_WORKSAFE_URL=http://192.168.1.25:8765
```

3. 若整合服務先前已開啟，先按 Ctrl+C 停止。用以下方式讓服務監聽你的區域網路 IP。FastAPI 和 Crow 繼續在同一台電腦的本機連接埠執行。

Windows PowerShell

```powershell
$env:WORKSAFE_HOST='192.168.1.25'
npm run serve:integrated
```

macOS 或 Linux shell

```sh
WORKSAFE_HOST=192.168.1.25 npm run serve:integrated
```

4. 先用手機瀏覽器開啟 `http://192.168.1.25:8765/` 確認可連線。接著在電腦另開終端機，進入 `worksafe-app` 資料夾，啟動 Expo，再掃描終端機顯示的 QR Code。

```sh
npx expo start --lan --clear
```

Expo Go 的 WebView 已包含在支援 SDK 的版本內。[Expo SDK 58 WebView 說明](https://docs.expo.dev/versions/v58.0.0/sdk/webview/)

## 4. 使用與檢查

- 按角色首頁的 **start**。縮小地圖可看裁罰雇主群組，放大可看分級色點。點公司標記的「完整裁罰紀錄與 AI 分析」，App 會打開公司頁。
- 公司頁可查看避雷指數、計算方式和法條，並在「向 AI 提問」輸入問題。回答會出現在送出按鈕下方。
- 手機連不上時，確認 `.env` 使用電腦的區域網路 IP、整合服務監聽同一 IP，並檢查作業系統防火牆是否允許私人網路連入 8765。變更 `.env` 後重新啟動 Expo。
- 電腦網站打得開但查詢失敗時，先從電腦檢查 http://127.0.0.1:8080/health 和 http://127.0.0.1:8000/health 。若後端使用不同連接埠，可在啟動整合服務前設定 `WORKSAFE_MAP_URL` 或 `WORKSAFE_AI_URL`。
- AI 顯示 401 時，在後端更新 `OPENAI_API_KEY` 並重啟 FastAPI。若顯示額度不足，請檢查 OpenAI API 專案的帳務與用量。
