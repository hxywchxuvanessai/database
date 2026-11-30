import json


MAX_AI_RECORDS = 10


def build_ai_payload(company_name, records, statistics):
    """建立精簡的 AI 分析資料，不影響原始查詢結果。"""

    samples = []

    for record in records[:MAX_AI_RECORDS]:

        law = (
            record.get("違法法規法條")
            or record.get("違反法令條款")
            or ""
        )

        samples.append({
            "處分日期": record.get("處分日期"),
            "違反法條": str(law)[:200],
            "違規內容": str(
                record.get("違反法規內容") or ""
            )[:100],
            "罰鍰金額": record.get("罰鍰金額"),
            "名稱比對類型": record.get("名稱比對類型")
        })

    payload = {
        "查詢企業名稱": company_name,
        "資料來源": "勞基法違規資料表",
        "查詢限制": (
            "最多50筆候選紀錄，僅依名稱搜尋，"
            "尚未確認企業身分"
        ),
        "候選紀錄總筆數": len(records),
        "AI參考樣本筆數": len(samples),
        "Python統計結果": statistics,
        "候選紀錄樣本": samples,
        "分析注意事項": (
            "統計以完整候選紀錄的Python統計結果為準。"
            "樣本僅供補充說明，不得視為完整紀錄。"
            "不得將候選紀錄直接歸屬於企業。"
            "不得自行重新計算或捏造統計數字。"
        )
    }

    return json.dumps(
        payload,
        ensure_ascii=False,
        default=str,
        separators=(",", ":")
    )
