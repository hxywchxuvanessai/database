from datetime import date
import re
import unicodedata

CATEGORY_SCORE = {"labor": 10, "equality": 15, "employment": 10, "promotion": 10, "safety": 20, "insurance": 15}

def _resolve_score(category):
    if not category:
        return 10
    parts = [p.strip().lower() for p in str(category).split(";") if p.strip()]
    if not parts:
        return 10
    scores = []
    for part in parts:
        if part in CATEGORY_SCORE:
            scores.append(CATEGORY_SCORE[part])
        elif "勞動基準法" in part or "勞基法" in part or "labor" in part:
            scores.append(CATEGORY_SCORE["labor"])
        elif "性別平等" in part or "equality" in part:
            scores.append(CATEGORY_SCORE["equality"])
        elif "就業服務" in part or "employment" in part:
            scores.append(CATEGORY_SCORE["employment"])
        elif "就業促進" in part or "promotion" in part:
            scores.append(CATEGORY_SCORE["promotion"])
        elif "職業安全衛生" in part or "職安" in part or "safety" in part:
            scores.append(CATEGORY_SCORE["safety"])
        elif "職災保險" in part or "保險" in part or "insurance" in part:
            scores.append(CATEGORY_SCORE["insurance"])
        else:
            scores.append(10)
    return max(scores)

def risk_index(cases, today):
    unique = {}
    for category, decision_on, number, law, content in cases:
        number = re.sub(r"\\s+", "", unicodedata.normalize("NFKC", number or ""))
        key = (number,) if number else (category, decision_on, law, content)
        try:
            age = (today - date.fromisoformat(decision_on or "")).days
            weight = 1 if 0 <= age <= 365 else 0.7 if 365 < age <= 1095 else 0.4
        except ValueError:
            weight = 0.4
        unique[key] = max(unique.get(key, 0), _resolve_score(category or law) * weight)
    count = len(unique)
    return count, round(min(100, sum(unique.values()) + 5 * count * count), 1)
