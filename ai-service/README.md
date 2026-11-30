# Labor Map AI Service

企業勞動違規候選紀錄查詢及 AI 分析服務。

## 技術架構

- Python
- FastAPI
- PostgreSQL
- Groq API
- Qwen AI
- Uvicorn

## Windows 安裝方式

1. 安裝相容版本的 Python。
2. 準備 PostgreSQL 資料庫及相關資料表。
3. 將 .env.example 複製為 .env。
4. 設定資料庫連線及 Groq API Key。
5. 執行 start_windows.bat。

## macOS 安裝方式

執行：

    ./start_mac.sh

## API 文件

服務啟動後開啟：

    http://127.0.0.1:8000/docs

## 企業分析 API

POST /analyze-company

Content-Type: application/json

Request:

    {
        "company_name": "台灣積體電路製造股份有限公司"
    }

Response 欄位：

- status：查詢狀態
- company_name：查詢企業名稱
- record_count：候選紀錄筆數
- statistics：Python 統計結果
- records：候選違規紀錄
- analysis：AI 分析結果
- warning：警告訊息

## API 狀態

- success：查詢及 AI 分析成功
- partial_success：資料查詢成功，但 AI 分析失敗
- no_records：查無相關候選紀錄

HTTP 400：企業名稱不可為空。
HTTP 422：請求格式錯誤。
HTTP 500：伺服器處理失敗。

## 注意事項

- 統計數字應直接使用 statistics。
- AI 分析僅供參考，不構成法律意見。
- 候選紀錄尚未確認企業身分。
- 每次最多回傳 50 筆候選紀錄。
- 查無紀錄不代表企業沒有違規。
- 不得將 API Key 或資料庫密碼放入 APP 前端。
- 跨裝置連線需另外設定伺服器網路。
