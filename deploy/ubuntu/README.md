# 在 Ubuntu 虛擬機上架設雇主雷達

適用 Ubuntu 22.04 / 24.04。安裝後地圖後端（8080）、AI 服務（8000）、網站（8765）會由 systemd 管理，開機自動啟動。

## 第一次安裝

```bash
git clone https://github.com/hxywchxuvanessai/database.git ~/employer-radar/database
bash ~/employer-radar/database/deploy/ubuntu/setup.sh
```

過程中會要求設定資料庫密碼。完成後還要：

1. 從自己的電腦傳地圖點位檔（`company-locations.json` 不在 GitHub 上）：
   ```powershell
   scp -P 24680 company-locations.json 帳號@虛擬機IP:~/employer-radar/database/backend/static/
   ```
2. 填入 OpenAI 金鑰：`nano ~/employer-radar/database/ai-service/.env`，存檔後執行
   `sudo systemctl restart employer-radar-ai`。

## 打開網站

網站只開在虛擬機本機（127.0.0.1），用 SSH 通道從自己的電腦連：

```powershell
ssh -p 24680 -L 8765:127.0.0.1:8765 帳號@虛擬機IP
```

連線視窗開著時，瀏覽器打開 http://localhost:8765/ 。用 localhost 開啟，「定位我附近」才能取得位置。

## 日常操作

| 要做的事 | 指令 |
|---|---|
| 看三個服務狀態 | `systemctl status employer-radar-map employer-radar-ai employer-radar-web` |
| 重新啟動 | `sudo systemctl restart employer-radar-map employer-radar-ai employer-radar-web` |
| 看錯誤紀錄 | `journalctl -u employer-radar-ai -n 50` （map、web 同理） |
| 更新到 GitHub 最新版本 | `bash ~/employer-radar/database/deploy/ubuntu/update.sh` |
| 備份資料庫 | `PGPASSWORD=密碼 pg_dump -h 127.0.0.1 -U postgres data \| gzip > ~/backups/db-$(date +%Y%m%d).sql.gz` |
