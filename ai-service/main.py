from ai_data_service import build_ai_payload

from fastapi import FastAPI, HTTPException
from pydantic import BaseModel
from groq import RateLimitError
from groq_client import analyze_company
from database import search_company_violations
from statistics_service import calculate_statistics
import json
import traceback


app = FastAPI(
    title="WorkSafe AI Service",
    description="企業勞動違規紀錄 AI 分析服務",
    version="1.3.0"
)


class CompanyRequest(BaseModel):
    company_data: str


class CompanySearchRequest(BaseModel):
    company_name: str


# 統一 AI 分析回傳格式
def normalize_analysis(result):

    if isinstance(result, str):
        result = json.loads(result)

    fields = [
        "summary",
        "violation_types",
        "risk_analysis",
        "job_seeker_advice",
        "conclusion"
    ]

    if not isinstance(result, dict):
        raise ValueError("AI 回傳格式錯誤")

    if not all(
        isinstance(result.get(field), str)
        and result[field].strip()
        for field in fields
    ):
        raise ValueError("AI 分析欄位不完整")

    return {
        field: result[field]
        for field in fields
    }


# 建立預設分析格式
def default_analysis(message):

    return {
        "summary": message,
        "violation_types": "暫無分析結果",
        "risk_analysis": "目前無法評估",
        "job_seeker_advice": "建議查閱官方公告及相關資料。",
        "conclusion": "資料不足，不代表企業沒有違規。"
    }


@app.get("/")
def root():

    return {
        "status": "success",
        "message": "WorkSafe AI Service is running"
    }


@app.get("/health")
def health():

    return {"status": "ok"}


@app.post("/analyze")
def analyze(request: CompanyRequest):

    if not request.company_data.strip():
        raise HTTPException(
            status_code=400,
            detail="企業資料不可為空"
        )

    try:
        result = normalize_analysis(
            analyze_company(request.company_data)
        )

        return {
            "status": "success",
            "analysis": result
        }

    except RateLimitError:
        raise HTTPException(
            status_code=429,
            detail="AI 服務使用額度超限，請稍後再試"
        )

    except Exception:
        traceback.print_exc()

        raise HTTPException(
            status_code=500,
            detail="AI 分析失敗"
        )


@app.post("/analyze-company")
def analyze_by_name(request: CompanySearchRequest):

    company_name = request.company_name.strip()

    if not company_name:
        raise HTTPException(
            status_code=400,
            detail="企業名稱不可為空"
        )

    # 1. 查詢資料庫及計算統計
    try:
        records = search_company_violations(company_name)

        statistics = calculate_statistics(records)

    except Exception:
        traceback.print_exc()

        raise HTTPException(
            status_code=500,
            detail="企業資料查詢或統計失敗"
        )

    # 2. 建立基本回傳資料
    response = {
        "status": "success",
        "company_name": company_name,
        "record_count": len(records),
        "statistics": statistics,
        "records": records,
        "analysis": None,
        "warning": None
    }

    # 3. 查無相關紀錄
    if not records:

        response["status"] = "no_records"

        response["analysis"] = default_analysis(
            "目前查詢範圍內未找到相關紀錄，"
            "不代表該企業沒有違規。"
        )

        return response

    # 4. 整理提供給 AI 的資料
    company_data = build_ai_payload(
        company_name,
        records,
        statistics
    )

    # 5. 呼叫 Groq AI
    try:
        result = analyze_company(company_data)

        response["analysis"] = normalize_analysis(result)

    except RateLimitError:

        response["status"] = "partial_success"

        response["warning"] = (
            "AI 服務使用額度超限，請稍後再試。"
        )

        response["analysis"] = default_analysis(
            "資料庫查詢成功，但 AI 暫時無法分析。"
        )

    except Exception:
        traceback.print_exc()

        response["status"] = "partial_success"

        response["warning"] = (
            "AI 分析失敗或回傳格式異常，"
            "但資料庫查詢及統計結果仍可使用。"
        )

        response["analysis"] = default_analysis(
            "資料庫查詢成功，但 AI 分析未完成。"
        )

    # 6. 回傳完整結果
    return response
