
import os
import json

from dotenv import load_dotenv
from groq import Groq
from prompts import SYSTEM_PROMPT

load_dotenv()

client = Groq(
    api_key=os.getenv("GROQ_API_KEY")
)

MODEL = os.getenv(
    "GROQ_MODEL",
    "qwen/qwen3.8-27b"
)

REQUIRED_FIELDS = [
    "summary",
    "violation_types",
    "penalty_explanation",
    "risk_analysis",
    "job_seeker_advice",
    "conclusion"
]


def analyze_company(company_data: str) -> dict:

    response = client.chat.completions.create(
        model=MODEL,
        messages=[
            {
                "role": "system",
                "content": SYSTEM_PROMPT
            },
            {
                "role": "user",
                "content": company_data
            }
        ],
        temperature=0.3,
        max_completion_tokens=800
    )

    choice = response.choices[0]

    if choice.finish_reason == "length":
        raise ValueError("AI 回答超過 Token 上限")

    content = choice.message.content

    if not content:
        raise ValueError("AI 未回傳分析內容")

    content = content.strip()

    if content.startswith("```"):
        content = content.split("\n", 1)[-1]
        content = content.rsplit("```", 1)[0].strip()

    try:
        result = json.loads(content)

    except json.JSONDecodeError as e:
        raise ValueError(
            "AI 回傳內容不是合法 JSON"
        ) from e

    if not isinstance(result, dict):
        raise ValueError("AI 回傳格式必須為 JSON 物件")

    for field in REQUIRED_FIELDS:
        if field not in result:
            raise ValueError(f"AI 回傳缺少欄位：{field}")

        if not isinstance(result[field], str):
            raise ValueError(f"欄位格式錯誤：{field}")

        if not result[field].strip():
            raise ValueError(f"欄位內容不可為空：{field}")

    return {
        field: result[field]
        for field in REQUIRED_FIELDS
    }
