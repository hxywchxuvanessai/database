import os
import json

from dotenv import load_dotenv
from openai import Omit, OpenAI
from prompts import SYSTEM_PROMPT

load_dotenv()

REQUIRED_FIELDS = [
    "summary",
    "violation_types",
    "penalty_explanation",
    "risk_analysis",
    "job_seeker_advice",
    "conclusion",
    "direct_answer",
]


class MissingOpenAIKeyError(ValueError):
    pass


def analyze_company(company_data: str) -> dict:
    api_key = os.getenv("OPENAI_API_KEY", "").strip()
    if not api_key:
        raise MissingOpenAIKeyError("OPENAI_API_KEY is required")

    model = os.getenv("OPENAI_MODEL", "").strip() or "gpt-6-luna"
    with OpenAI(api_key=api_key, timeout=45.0, max_retries=0) as client:
        response = client.chat.completions.create(
            model=model,
            reasoning_effort=(
                "none"
                if model.startswith("gpt-6-luna")
                else ("minimal" if model == "gpt-5-mini" else Omit())
            ),
            messages=[
                {"role": "system", "content": SYSTEM_PROMPT},
                {"role": "user", "content": company_data},
            ],
            store=False,
            max_completion_tokens=4000,
            response_format={
                "type": "json_schema",
                "json_schema": {
                    "name": "company_analysis",
                    "strict": True,
                    "schema": {
                        "type": "object",
                        "properties": {
                            **{field: {"type": "string"} for field in REQUIRED_FIELDS},
                            "source_refs": {"type": "array", "items": {"type": "integer"}},
                        },
                        "required": [*REQUIRED_FIELDS, "source_refs"],
                        "additionalProperties": False,
                    },
                },
            },
        )

    choice = response.choices[0]

    if choice.finish_reason == "length":
        raise ValueError("AI 回答超過 Token 上限")

    content = choice.message.content

    if not content:
        raise ValueError("AI 未回傳分析內容")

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

    return result
