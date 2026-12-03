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


# 求職者常用店名查詢，但裁罰公告登記的是公司法定名稱。鍵為小寫、無空白。
BRAND_ALIASES = {
    "康是美": "統一生活事業股份有限公司",
    "7-11": "統一超商股份有限公司",
    "7-eleven": "統一超商股份有限公司",
    "全家": "全家便利商店股份有限公司",
    "全聯": "全聯實業股份有限公司",
    "星巴克": "統一星巴克股份有限公司",
    "麥當勞": "和德昌股份有限公司",
    "萊爾富": "萊爾富國際股份有限公司",
    "屈臣氏": "臺灣屈臣氏個人用品商店股份有限公司",
    "家樂福": "家福股份有限公司",
}


def extract_company_name(value):
    """移除尾端疑似負責人的括號資訊。"""

    text = normalize_company_name(value)
    text = re.sub(r"\([^()]*\)$", "", text)

    return BRAND_ALIASES.get(text.lower(), text)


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
