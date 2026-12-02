import json
from penalty_law import article_notes


MAX_AI_RECORDS = 10


def build_ai_payload(company_name, records, statistics, advice_prompt=None):
    """建立精簡的 AI 分析資料，不影響原始查詢結果。"""

    samples = []

    for reference, record in enumerate(records[:MAX_AI_RECORDS], start=1):

        law = (
            record.get("違法法規法條")
            or record.get("違反法令條款")
            or ""
        )

        samples.append({
            "引用編號": reference,
            "處分日期": record.get("處分日期"),
            "處分字號": record.get("處分字號"),
            "違反法條": str(law)[:200],
            "法條參考說明": article_notes(law),
            "違規內容": str(
                record.get("違反法規內容") or ""
            )[:320],
            "罰鍰金額": record.get("罰鍰金額"),
            "名稱比對類型": record.get("名稱比對類型")
        })

    payload = {
        "查詢企業名稱": company_name,
        "資料來源": "七張公開勞動裁罰資料表",
        "查詢限制": (
            "最多50筆候選紀錄，優先比對完整名稱，"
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

    if advice_prompt and advice_prompt.strip():
        payload["求職建議提問"] = advice_prompt.strip()

    return json.dumps(
        payload,
        ensure_ascii=False,
        default=str,
        separators=(",", ":")
    )
