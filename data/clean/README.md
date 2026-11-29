# 雇主雷達資料來源

| 檔案 | 原始列數 | 整理後列數 | 來源 |
|---|---:|---:|---|
| 違反勞動基準法單位.csv | 80,410 | 80,389 | [GitHub 原檔](https://github.com/hxywchxuvanessai/database/blob/main/worksafe_csv%E6%AA%94/%E9%81%95%E5%8F%8D%E5%8B%9E%E5%8B%95%E5%9F%BA%E6%BA%96%E6%B3%95%E5%96%AE%E4%BD%8D.csv) |
| 違反就業促進法單位.csv | 2 | 2 | [GitHub 原檔](https://github.com/hxywchxuvanessai/database/blob/main/worksafe_csv%E6%AA%94/%E9%81%95%E5%8F%8D%E5%B0%B1%E6%A5%AD%E4%BF%83%E9%80%B2%E6%B3%95%E5%96%AE%E4%BD%8D.csv) |
| 違反就業服務法單位.csv | 95 | 95 | [GitHub 原檔](https://github.com/hxywchxuvanessai/database/blob/main/worksafe_csv%E6%AA%94/%E9%81%95%E5%8F%8D%E5%B0%B1%E6%A5%AD%E6%9C%8D%E5%8B%99%E6%B3%95%E5%96%AE%E4%BD%8D.csv) |
| 違反性別平等工作法單位.csv | 1,387 | 1,387 | [GitHub 原檔](https://github.com/hxywchxuvanessai/database/blob/main/worksafe_csv%E6%AA%94/%E9%81%95%E5%8F%8D%E6%80%A7%E5%88%A5%E5%B9%B3%E7%AD%89%E5%B7%A5%E4%BD%9C%E6%B3%95%E5%96%AE%E4%BD%8D.csv) |
| 違反職安法單位.csv | 83,892 | 83,871 | [GitHub 原檔](https://github.com/hxywchxuvanessai/database/blob/main/worksafe_csv%E6%AA%94/%E9%81%95%E5%8F%8D%E8%81%B7%E5%AE%89%E6%B3%95%E5%96%AE%E4%BD%8D.csv) |
| 違反職災法單位.csv | 26,827 | 26,827 | [GitHub 原檔](https://github.com/hxywchxuvanessai/database/blob/main/worksafe_csv%E6%AA%94/%E9%81%95%E5%8F%8D%E8%81%B7%E7%81%BD%E6%B3%95%E5%96%AE%E4%BD%8D.csv) |
| **裁罰合計** | **192,613** | **192,571** | |
| 全國營業稅籍登記.csv | 1,716,095 | 1,716,094 | [GitHub 原檔](https://github.com/hxywchxuvanessai/database/blob/main/data/raw/BGMOPEN1.zip) · [政府資料開放平臺](https://data.gov.tw/dataset/9400) |

整理後的裁罰 CSV 位於 [penalties/](penalties/)，營業登記 CSV 包在 [business-registrations.zip](business-registrations.zip) 裡。

## 整理方式

- 勞基法保留 80,410 列的版本。79,580 列的 data/raw 版本高度重疊，且有 162 條整列內容只出現在該版本。406 列的「新」檔有 403 列的處分書文號可在大檔找到，依取較多版本的規則整份略過。
- 裁罰依各法規保留原欄位和空值，僅移除同一檔內的完全相同列。就業促進法從 CP950 轉為 UTF-8。
- 兩個營業登記 ZIP 的內部 CSV 完全相同，採用 data/raw/BGMOPEN1.zip。排除 1 列統編格式不符的紀錄，統編以文字匯入。
- 裁罰筆數依各檔去除完全相同列後加總，跨法規的案件關聯未合併。GitHub 原檔及 PostgreSQL 未修改。
