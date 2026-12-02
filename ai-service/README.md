# Labor Map AI Service

企業勞動違規候選紀錄查詢及 AI 分析服務。

## 技術架構

- Python
- FastAPI
- PostgreSQL
- OpenAI API（預設模型為 GPT-5 mini）
- Uvicorn

## Windows 安裝方式

1. 安裝相容版本的 Python。
2. 準備 PostgreSQL 資料庫及相關資料表。
3. 將 .env.example 複製為 .env。
4. 設定資料庫連線，並在後端 `.env` 填入 `OPENAI_API_KEY`。金鑰可在 [OpenAI API 平台](https://platform.openai.com/api-keys) 建立，API 專案需有可用額度。
5. 執行 start_windows.bat。

已有 `.env` 的組員可以保留資料庫設定，加入 `OPENAI_API_KEY` 和 `OPENAI_MODEL` 後重啟服務。金鑰留空時仍可查詢裁罰資料。自訂模型需支援 Chat Completions 的 Structured Outputs。

## macOS 安裝方式

先完成上述資料庫與 `.env` 設定，再執行：

    ./start_mac.sh

## API 文件

服務啟動後開啟：

    http://127.0.0.1:8000/docs

## 企業分析 API

POST /analyze-company

Content-Type: application/json

Request:

    {
        "company_name": "台灣積體電路製造股份有限公司",
        "advice_prompt": "面試時可以怎麼確認加班申報方式？"
    }

Response 欄位：

- status：查詢狀態
- company_name：查詢企業名稱
- record_count：候選紀錄筆數
- statistics：Python 統計結果
- records：候選違規紀錄
- analysis：AI 分析結果
- answer：提問的直接回答與引用的候選裁罰紀錄，有 AI 回覆時提供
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
