from datetime import date
import re
import unicodedata

# Prototype parameters. The slide gives the formula but no numeric weights.
CATEGORY_SCORE = {"labor": 10, "equality": 15, "employment": 10, "promotion": 10,
                  "safety": 20, "insurance": 15}
def risk_index(cases, today):
    unique = {}
    for category, decision_on, number, law, content in cases:
        number = re.sub(r"\s+", "", unicodedata.normalize("NFKC", number or ""))
        key = (number,) if number else (category, decision_on, law, content)
        try:
            age = (today - date.fromisoformat(decision_on or "")).days
            weight = 1 if 0 <= age <= 365 else 0.7 if 365 < age <= 1095 else 0.4
        except ValueError:
            weight = 0.4
        unique[key] = max(unique.get(key, 0), CATEGORY_SCORE[category] * weight)
    count = len(unique)
    return count, round(min(100, sum(unique.values()) + 5 * count * count), 1)
