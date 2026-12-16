from agent import run_agent
from ai_data_service import MAX_AI_RECORDS, build_ai_payload
from penalty_law import article_notes

from fastapi import FastAPI
from fastapi import HTTPException
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field
from openai import AuthenticationError, RateLimitError


def log_error():
    """除了印在視窗，也把錯誤寫進 ai-service/ai_error.log，方便事後查看。"""
    traceback.print_exc()
    try:
        from datetime import datetime
        from pathlib import Path
        with open(Path(__file__).with_name("ai_error.log"), "a", encoding="utf-8") as f:
            f.write(f"===== {datetime.now():%Y-%m-%d %H:%M:%S}\n{traceback.format_exc()}\n")
    except OSError:
        pass
from openai_client import MissingOpenAIKeyError, analyze_company
from database import company_risk, search_company_violations
from statistics_service import calculate_statistics
from collections import deque
from fastapi.responses import StreamingResponse
import hashlib
import json
import os
import queue
import re
import threading
import time
import traceback


app = FastAPI(
    title="WorkSafe AI Service",
    description="企業勞動違規紀錄 AI 分析服務",
    version="1.3.0"
)
# 網頁版經整合伺服器同源呼叫，不需要開放所有來源。其他來源以環境變數 ALLOWED_ORIGINS 指定（逗號分隔）。
ALLOWED_ORIGINS = [o.strip() for o in os.getenv(
    "ALLOWED_ORIGINS", "http://127.0.0.1:8765,http://localhost:8765,http://localhost:8081"
).split(",") if o.strip()]
app.add_middleware(CORSMiddleware, allow_origins=ALLOWED_ORIGINS, allow_methods=['GET', 'POST'], allow_headers=['Content-Type'])

# Agent 每次執行都會花費 OpenAI 額度，限制每分鐘次數。
AGENT_LIMIT_PER_MINUTE = int(os.getenv("AGENT_LIMIT_PER_MINUTE", "10"))
_agent_calls = deque()
_agent_lock = threading.Lock()


def check_agent_limit():
    with _agent_lock:
        now = time.monotonic()
        while _agent_calls and now - _agent_calls[0] > 60:
            _agent_calls.popleft()
        if len(_agent_calls) >= AGENT_LIMIT_PER_MINUTE:
            raise HTTPException(status_code=429, detail="Agent 使用次數過多，請一分鐘後再試。")
        _agent_calls.append(now)


class CompanyRequest(BaseModel):
    company_data: str


class CompanySearchRequest(BaseModel):
    company_name: str
    advice_prompt: str | None = Field(default=None, max_length=500)
    generate_ai: bool = True
    case_id: str | None = Field(default=None, pattern=r'^[0-9a-f]{64}$')


# 統一 AI 分析回傳格式
def normalize_analysis(result):

    if isinstance(result, str):
        result = json.loads(result)

    fields = [
        "summary",
        "violation_types",
        "penalty_explanation",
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
        "penalty_explanation": "",
        "risk_analysis": "目前無法評估",
        "job_seeker_advice": "建議查閱官方公告及相關資料。",
        "conclusion": "資料不足，不代表企業沒有違規。"
    }


def case_id(row):
    data = json.dumps(row, ensure_ascii=False, default=str, sort_keys=True)
    return hashlib.sha256(data.encode("utf-8")).hexdigest()


def penalty_case(row):
    law = row.get("違法法規法條") or row.get("違反法令條款")
    return {
        "id": case_id(row),
        "employer": row.get("事業單位名稱或負責人"),
        "authority": row.get("主管機關"),
        "fine": row.get("罰鍰金額"),
        "date": row.get("處分日期"),
        "number": row.get("處分字號"),
        "law": law,
        "content": row.get("違反法規內容"),
        "article_notes": article_notes(law),
    }


def evidence_advice(records):
    topics = (
        ("加班", "請雇主說明加班申請、工時記錄及加班費計算方式，並請求書面範例。"),
        ("工資", "請確認錄用通知是否載明底薪、津貼、發薪日及各項扣款。"),
        ("休假", "請確認排班、休息日出勤與請假流程，並查閱書面規則。"),
        ("安全", "請確認上工前的安全教育、必要防護具及事故通報流程。"),
        ("保險", "請確認到職投保日期及可查核的投保資料。"),
        ("性別", "請確認招募評估標準，以及職場申訴與保密流程。"),
        ("徵才", "請核對徵才廣告、實際工作內容及書面錄用條件。"),
    )
    evidence = " ".join(
        f"{record.get('違法法規法條') or ''} {record.get('違反法規內容') or ''}"
        for record in records
    )
    matches = [f"候選紀錄涉及「{topic}」。{advice}" for topic, advice in topics if topic in evidence]
    if matches:
        return " ".join(matches[:3])
    law = next((record["違法法規法條"] for record in records if record.get("違法法規法條")), "")
    return (
        f"候選紀錄所列法條為「{law[:100]}」。請先核對處分原文與雇主身分，再詢問現行書面制度及其適用範圍。"
        if law else "候選紀錄內容有限。請先核對處分原文與雇主身分，面試時確認書面聘僱條件。"
    )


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

    except MissingOpenAIKeyError:
        raise HTTPException(status_code=503, detail="AI 後端尚未設定 OPENAI_API_KEY")

    except RateLimitError:
        raise HTTPException(
            status_code=429,
            detail="AI 服務使用額度超限，請稍後再試"
        )

    except Exception:
        log_error()

        raise HTTPException(
            status_code=500,
            detail="AI 分析失敗"
        )


class AgentRequest(BaseModel):
    goal: str = Field(min_length=1, max_length=500)
    company_name: str | None = Field(default=None, max_length=66)


@app.post("/api/agent")
@app.post("/agent")
def agent(request: AgentRequest):
    goal = request.goal.strip()
    if not goal:
        raise HTTPException(status_code=400, detail="請輸入要 Agent 完成的目標")
    check_agent_limit()
    return run_agent(goal, (request.company_name or "").strip() or None)


@app.post("/api/agent/stream")
@app.post("/agent/stream")
def agent_stream(request: AgentRequest):
    """以 NDJSON 逐行回傳 Agent 進度，最後一行是完整結果。"""
    goal = request.goal.strip()
    if not goal:
        raise HTTPException(status_code=400, detail="請輸入要 Agent 完成的目標")
    check_agent_limit()
    events = queue.Queue()

    def work():
        try:
            result = run_agent(goal, (request.company_name or "").strip() or None, emit=events.put)
            events.put({"type": "result", "result": result})
        except Exception:
            log_error()
            events.put({"type": "error", "message": "Agent 執行失敗，請稍後再試。"})
        finally:
            events.put(None)

    threading.Thread(target=work, daemon=True).start()
    lines = (json.dumps(event, ensure_ascii=False, default=str) + "\n" for event in iter(events.get, None))
    return StreamingResponse(lines, media_type="application/x-ndjson")


@app.post("/api/analyze-company")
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

        if request.case_id:
            records = [row for row in records if case_id(row) == request.case_id][:1]
            if not records:
                raise HTTPException(status_code=404, detail="找不到選取的公告，請重新查詢。")

        statistics = calculate_statistics(records)
        risk = None if request.case_id else company_risk(company_name)

    except HTTPException:
        raise
    except Exception:
        log_error()

        raise HTTPException(
            status_code=500,
            detail="企業資料查詢或統計失敗"
        )

    # 2. 建立基本回傳資料
    response = {
        "status": "success",
        "company_name": company_name,
        "record_count": len(records),
        "risk": risk,
        "penalty_cases": [penalty_case(row) for row in records],
        "answer": None,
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

    if not request.generate_ai:
        response["status"] = "record_advice"
        response["analysis"] = default_analysis(
            f"查到 {len(records)} 筆候選裁罰紀錄，請核對雇主名稱與處分原文。"
        )
        response["analysis"]["job_seeker_advice"] = evidence_advice(records)
        return response

    # 4. 整理提供給 AI 的資料
    company_data = build_ai_payload(
        company_name,
        records,
        statistics,
        advice_prompt=request.advice_prompt,
    )

    # 5. 呼叫 OpenAI
    try:
        result = analyze_company(company_data)

        response["analysis"] = normalize_analysis(result)
        source_refs = result.get("source_refs")
        references = list(dict.fromkeys(
            ref for ref in source_refs
            if type(ref) is int and 1 <= ref <= min(len(records), MAX_AI_RECORDS)
        ))[:3] if isinstance(source_refs, list) else []
        response["answer"] = {
            "text": re.sub(
                r"【紀錄(\d{1,3})】",
                lambda match: match[0] if int(match[1]) in references else "",
                result["direct_answer"],
            ),
            "sources": [
                {"reference": ref, **penalty_case(records[ref - 1])}
                for ref in references
            ],
        }

    except MissingOpenAIKeyError:
        response["status"] = "partial_success"
        response["warning"] = "請在 AI 後端的 .env 設定 OPENAI_API_KEY 並重啟服務。"
        response["analysis"] = default_analysis("資料庫查詢成功，AI 尚未設定金鑰。")

    except AuthenticationError:
        response["status"] = "partial_success"
        response["warning"] = "OpenAI 金鑰驗證失敗（401）。請更新 OPENAI_API_KEY 並重啟 AI 服務。"
        response["analysis"] = default_analysis("資料庫查詢成功，AI 金鑰驗證失敗。")

    except RateLimitError as error:

        response["status"] = "partial_success"

        response["warning"] = (
            "OpenAI API 額度不足，請檢查專案帳務與用量。"
            if error.code == "insufficient_quota"
            else "OpenAI API 呼叫頻率達上限，請稍後再試。"
        )

        response["analysis"] = default_analysis(
            "資料庫查詢成功，但 AI 暫時無法分析。"
        )

    except Exception:
        log_error()

        response["status"] = "partial_success"

        response["warning"] = (
            "AI 分析失敗或回傳格式異常，"
            "但資料庫查詢及統計結果仍可使用。"
        )

        response["analysis"] = default_analysis(
            "資料庫查詢成功，但 AI 分析未完成。"
        )

    # 6. 回傳完整結果
    if response["status"] == "partial_success" and records:
        response["warning"] += " 下方求職建議由公開裁罰紀錄的規則比對提供。"
        report = response["analysis"]
        laws = list(statistics.get("各法條紀錄次數", {}))[:3]
        report["summary"] = f"查到 {len(records)} 筆候選裁罰紀錄，請先核對雇主名稱與處分原文。"
        if laws:
            report["violation_types"] = "候選紀錄所列法條：" + "、".join(laws)
        report["risk_analysis"] = "可將候選紀錄涉及的議題列為面試查證重點。"
        report["job_seeker_advice"] = evidence_advice(records)
    return response
