# WorkSafe 整合版

本機預覽使用 http://127.0.0.1:8765/。在角色首頁按 **start** 進入搜尋，選擇公司後可查看地圖、裁罰及候選營業登記地址。提交自訂問題後，AI 回答會出現在送出按鈕下方。

前端專案在本儲存庫的 [`worksafe-app/`](../worksafe-app) 資料夾（原本的 Jimzzzo0/worksafe-app 已不再使用）。

## 啟動順序

1. 在 PostgreSQL 建立 `data` 資料庫，執行 `sql/sql/01_create_tables.sql`，匯入 `worksafe_csv檔` 中對應的八份資料，並用 `sql/02_verify_counts.sql` 核對。最後執行 `sql/04_map_penalties_view.sql`。CSV 匯入時以檔案欄位順序指定匯入欄位，讓 `id` 及營登的 `created_at` 使用資料庫預設值。
2. 用 CMake 與 vcpkg 建置 `backend`（依賴見 `backend/vcpkg.json`），啟動 `employer_radar_api`，確認 `http://127.0.0.1:8080/health` 可連線。用 `PGPASSWORD` 設定本機 PostgreSQL 密碼；資料庫名稱預設為 `data`，可用 `PGDATABASE` 調整。
3. 依 [AI 服務安裝教學](../ai-service/README.md) 設定本機資料庫連線與 `OPENAI_API_KEY`，再執行 `start_windows.bat`。AI API 使用連接埠 8000。依下方步驟重建門牌座標快照，才能載入批次點位與分級標記。
4. 在本儲存庫的 `worksafe-app` 資料夾執行以下指令，再開啟 `http://127.0.0.1:8765/`。

```powershell
npm ci
npm run build:web
npm run serve:integrated
```

整合服務預設只監聽本機。原生 Expo 開發時，`EXPO_PUBLIC_WORKSAFE_URL` 要指向手機可連線的整合服務 URL。手機透過同一個網址使用地圖和 AI。詳細啟動方式見前端專案 README。

## 已驗證的行為

- 角色首頁按 **start** 可進入搜尋，選擇公司可看到地圖。
- 搜尋「得勝者文教股份有限公司」時，瀏覽器內的地圖顯示三筆裁罰及候選地址。
- AI 公司頁可自訂提問，回覆直接出現在送出按鈕下方。OpenAI API 專案有可用額度時可生成回答。模型無法使用時仍會顯示公告資料與備援建議。


## 首頁批次裁罰地圖

> **全台版本：** 改用 [tools/doorplates](../tools/doorplates/README.md) 可一次下載 19 個縣市的門牌座標並產生快照（不需 pyproj），目前約 77% 的裁罰公司可定位。查詢頁地圖支援「📍 我附近」、畫面內公司清單（依距離、避雷指數或裁罰數排序）與風險等級篩選，不必輸入公司名稱。

經 PostgreSQL 比對後，使用官方門牌點位生成靜態地圖資料。來源為 [臺北市門牌位置數值資料](https://data.gov.tw/dataset/155472)，提供機關為臺北市政府民政局，採政府資料開放授權條款第 1 版。先下載 CSV，再於 database 儲存庫根目錄執行。

```powershell
& ./ai-service/.venv/Scripts/python.exe -m pip install pyproj
& ./ai-service/.venv/Scripts/python.exe ./backend/build_company_locations.py --taipei C:/path/to/taipei-address.csv --taichung C:/path/to/taichung-address.csv --pingtung C:/path/to/pingtung-address.csv
```

若有其他縣市的合法可用資料，可將門牌和 WGS84 經緯度整理成 UTF-8 CSV，欄名為 `address,longitude,latitude`，並以每份檔案各一個 `--wgs84 路徑` 加入。建議以提供機關和資料集名稱為檔名，地圖會用檔名標示來源。快照存於 `backend/static/company-locations.json`，更新裁罰、營登或門牌資料後可重跑產生。更新整合伺服器程式後需重啟該服務。

統計以去除末尾括號後的裁罰雇主名稱去重。名稱須能唯一配對營登地址，且門牌須有可用座標，才會畫點。地圖顯示候選營登地址，實際違規地點以原始裁罰資料為準。

## Windows 地圖後端建置範例

先安裝 Visual Studio Build Tools 的 C++ 工作負載、CMake 和 vcpkg。在 database 專案根目錄執行，並將 `C:/vcpkg` 換成實際路徑。

```powershell
$env:VCPKG_ROOT = 'C:/vcpkg'
cmake -S backend -B backend/build "-DCMAKE_TOOLCHAIN_FILE=$env:VCPKG_ROOT/scripts/buildsystems/vcpkg.cmake"
cmake --build backend/build --config Release
$env:PGDATABASE = 'data'
$env:PGPASSWORD = '你的本機 PostgreSQL 密碼'
& ./backend/build/Release/employer_radar_api.exe
```

保持地圖服務、FastAPI 和整合服務的終端機開啟。若 CMake 選用單組態產生器，執行檔會直接位於 `backend/build`。

## 避雷指數與全台檢視

簡報第 6 頁的算式採 `min(100, Σ(Sᵢ × Tᵢ + 5N))`，5N 位於加總括號內。N 為以處分字號去重的案件數，無字號時以類型、日期、法條及內容去重。候選同名雇主仍需核對。簡報未給數值參數，暫定類型分數依資料表為勞基法 10、性平 15、就業服務與就業促進各 10、職安 20、職災保險 15。時間權重為近 365 天 1、366–1095 天 0.7，其餘及日期不詳 0.4。低級低於 30 分、中級為 30 至未滿 60 分、高級為 60 至 100 分。

更新時，請先在 PostgreSQL 執行新版 `sql/04_map_penalties_view.sql`，再重啟 AI 服務。臨時無法使用模型時，公司頁顯示根據候選裁罰內容整理的規則建議。匯入臺中及屏東官方 CSV 時可分別使用 `--taichung` 和 `--pingtung`。全台縣市統計的標記顯示候選地址數與已定位數。

- [臺中市 GIS 門牌資料](https://data.gov.tw/dataset/177460)
- [屏東縣全縣門牌檔](https://data.gov.tw/dataset/170847)

## 版本變更

- 搜尋卡片、定位圖釘及單一公司點位可開啟公司頁。
- 公司頁立即顯示避雷指數、計算說明、裁罰內容與依紀錄整理的求職建議。使用者可修改提問，請 AI 按公開處分內容提供白話解釋。
- 全台底圖提供 22 縣市統計。已配對的門牌點位來自臺北市、臺中市與屏東縣，樣本快照約有 7,958 個雇主名稱。請依前面的匯入步驟重建快照。
- `sql/02_verify_counts.sql` 的預期總數為 1,909,114 筆。僅當完整勞基法表仍誤載 406 筆、職安與職災表皆空白時，才使用 `sql/repair_database.ps1` 執行原資料修復流程。
