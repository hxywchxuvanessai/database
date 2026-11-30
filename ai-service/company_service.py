import re
import unicodedata


def normalize_company_name(value):
    """統一企業名稱文字格式。"""

    if value is None:
        return ""

    text = unicodedata.normalize("NFKC", str(value))
    text = text.replace("台", "臺")
    text = re.sub(r"\s+", "", text)

    return text


def extract_company_name(value):
    """移除尾端疑似負責人的括號資訊。"""

    text = normalize_company_name(value)
    text = re.sub(r"\([^()]*\)$", "", text)

    return text


def classify_company_match(query, record_name):
    """判斷企業名稱文字比對類型。"""

    query_name = extract_company_name(query)
    target_name = extract_company_name(record_name)

    if not query_name or not target_name:
        return "無法比對"

    if query_name == target_name:
        return "名稱完全相符"

    if target_name.startswith(query_name):
        return "名稱前綴相符"

    if query_name in target_name:
        return "名稱部分相符"

    return "名稱不相符"
