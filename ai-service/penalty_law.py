import re
import unicodedata


LABOR_ARTICLE_NOTES = {
    "24": "規範延長工時時的加班費，也規定休息日出勤時的工資加給。",
    "30": "規範正常工時、部分彈性工時安排，以及雇主的出勤紀錄義務。",
    "30:5": "雇主必須備妥勞工的出勤紀錄，並保存五年。",
    "30:6": "雇主要每天記下勞工的出勤時間，精確到分鐘。勞工申請自己的出勤紀錄副本時，雇主也須提供。",
    "32-1": "規範加班或休息日出勤後如何協議補休，以及期限屆滿或離職時，未休完的時數如何發給工資。",
    "36": "規範每七日的例假與休息日；符合特定彈性工時條件時，有不同的排班規則。",
    "39": "規範法定假期的工資照給，以及經勞工同意於休假日出勤時的工資加給。",
}


def article_notes(law):
    text = unicodedata.normalize("NFKC", law or "")
    articles = dict.fromkeys(re.findall(
        r"(?:勞動基準法|勞基法)\s*第\s*(\d+(?:-\d+)?)\s*條(?:\s*第\s*(\d+)\s*項)?",
        text,
    ))
    return [
        {
            "title": f"勞動基準法第{article}條" + (f"第{paragraph}項" if f"{article}:{paragraph}" in LABOR_ARTICLE_NOTES else ""),
            "summary": LABOR_ARTICLE_NOTES.get(f"{article}:{paragraph}", LABOR_ARTICLE_NOTES[article]),
            "url": f"https://laws.mol.gov.tw/FLAW/FLAWDOC01.aspx?id=FL014930&flno={article}",
        }
        for article, paragraph in articles
        if article in LABOR_ARTICLE_NOTES
    ]
