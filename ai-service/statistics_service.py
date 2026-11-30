
from collections import Counter
from datetime import date
import re
import unicodedata


def parse_amount(value):
    """將罰鍰金額轉換為整數。"""

    if value is None:
        return None

    text = unicodedata.normalize("NFKC", str(value))
    text = text.strip()
    text = text.replace(",", "")
    text = text.replace("元", "")
    text = text.replace("新臺幣", "")
    text = text.replace("新台幣", "")
    text = text.replace("NT$", "").strip()

    if re.fullmatch(r"[0-9]+", text):
        return int(text)

    return None


def normalize_date(value):
    """將民國或西元日期統一為西元日期。"""

    if not value:
        return None

    text = re.sub(r"[-/.\s]", "", str(value))

    if not text.isdigit():
        return None

    try:
        if len(text) == 7:
            year = int(text[:3]) + 1911
            month = int(text[3:5])
            day = int(text[5:7])

        elif len(text) == 8:
            year = int(text[:4])
            month = int(text[4:6])
            day = int(text[6:8])

        else:
            return None

        return date(year, month, day).isoformat()

    except ValueError:
        return None


def normalize_law(value):
    """統一法規名稱及文字格式。"""

    if not value:
        return ""

    text = unicodedata.normalize("NFKC", str(value))

    # 移除空白
    text = re.sub(r"\s+", "", text)

    # 統一法規簡稱
    aliases = {
        "勞基法": "勞動基準法",
        "職安法": "職業安全衛生法",
        "性平法": "性別平等工作法",
        "性別工作平等法": "性別平等工作法"
    }

    for short_name, full_name in aliases.items():
        text = text.replace(short_name, full_name)

    # 移除結尾標點符號
    text = text.strip("。.,，;；")

    return text


def calculate_statistics(records):
    """統計企業候選違規紀錄。"""

    amounts = []
    law_counter = Counter()
    authority_counter = Counter()
    year_counter = Counter()
    match_counter = Counter()
    dates = []

    for record in records:

        # 名稱比對類型
        match_type = (
            record.get("名稱比對類型")
            or "未提供比對類型"
        )
        match_counter[match_type] += 1

        # 1. 罰鍰金額
        amount = parse_amount(
            record.get("罰鍰金額")
        )

        if amount is not None:
            amounts.append(amount)

        # 2. 違反法條
        law = (
            record.get("違法法規法條")
            or record.get("違反法令條款")
            or ""
        )

        laws = re.split(r"[、；;\n]+", law)

        # 法條正規化及單筆紀錄內去重
        normalized_laws = {
            normalize_law(item)
            for item in laws
        }

        for item in sorted(normalized_laws):
            if item:
                law_counter[item] += 1

        # 3. 主管機關
        authority = record.get("主管機關")

        if authority:
            authority = str(authority).strip()

            if authority:
                authority_counter[authority] += 1

        # 4. 處分日期
        penalty_date = normalize_date(
            record.get("處分日期")
        )

        if penalty_date:
            dates.append(penalty_date)
            year_counter[penalty_date[:4]] += 1

    # 5. 回傳統計結果
    return {
        "統計日期": date.today().isoformat(),

        "候選紀錄總筆數": len(records),

        "已知罰鍰金額筆數": len(amounts),

        "未知罰鍰金額筆數":
            len(records) - len(amounts),

        "已知罰鍰金額合計": sum(amounts),

        "最高單筆罰鍰":
            max(amounts) if amounts else None,

        "最低單筆罰鍰":
            min(amounts) if amounts else None,

        "最早處分日期":
            min(dates) if dates else None,

        "最近處分日期":
            max(dates) if dates else None,

        "各法條紀錄次數":
            dict(law_counter.most_common()),

        "各主管機關紀錄次數":
            dict(authority_counter.most_common()),

        "各名稱比對類型筆數":
            dict(match_counter.most_common()),

        "各年度紀錄筆數":
            dict(sorted(year_counter.items()))
    }
