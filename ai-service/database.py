import os
from contextlib import closing
from datetime import date
import psycopg2
from psycopg2.extras import RealDictCursor
from dotenv import load_dotenv
from risk_index import risk_index

from company_service import (
    extract_company_name,
    classify_company_match
)

load_dotenv()


def get_connection():
    conn = psycopg2.connect(
        host=os.getenv("DB_HOST"),
        port=os.getenv("DB_PORT"),
        dbname=os.getenv("DB_NAME"),
        user=os.getenv("DB_USER"),
        password=os.getenv("DB_PASSWORD"),
        connect_timeout=5
    )

    conn.set_session(readonly=True)
    return conn


def company_risk(company_name):
    key = extract_company_name(company_name)
    if not key:
        return None
    with closing(get_connection()) as conn, conn.cursor() as cursor:
        cursor.execute(
            """
            SELECT category, decision_on, decision_number, violated_law, violation_content
            FROM public.penalties_raw
            WHERE regexp_replace(replace(normalize(employer_key, NFKC), '台', '臺'),
                                 '[[:space:]]+', '', 'g') = %s
            """,
            (key,),
        )
        cases = cursor.fetchall()
    if not cases:
        return None
    count, score = risk_index(cases, date.today())
    return {"score": score, "case_count": count, "level": "高" if score >= 60 else "中" if score >= 30 else "低"}


def test_connection():
    conn = get_connection()

    try:
        with conn.cursor() as cursor:
            cursor.execute("SELECT current_database();")
            result = cursor.fetchone()

            print("PostgreSQL 連線成功！")
            print("目前資料庫：", result[0])
    finally:
        conn.close()


def search_company_violations(company_name):
    normalized_name = extract_company_name(company_name)

    if not normalized_name:
        return []

    conn = get_connection()

    try:
        with conn.cursor(
            cursor_factory=RealDictCursor
        ) as cursor:

            cursor.execute(
                """
                WITH matching AS (
                    SELECT *, regexp_replace(replace(normalize(employer_key, NFKC),
                        '台', '臺'), '[[:space:]]+', '', 'g') AS name_key
                    FROM public.penalties_raw
                ), candidates AS (
                    SELECT *, bool_or(name_key = %s) OVER () AS has_exact
                    FROM matching
                    WHERE strpos(name_key, %s) > 0
                )
                SELECT employer_name AS "事業單位名稱或負責人", decision_on AS "處分日期",
                       decision_number AS "處分字號", violated_law AS "違法法規法條",
                       violation_content AS "違反法規內容", fine_amount AS "罰鍰金額",
                       authority AS "主管機關", category
                FROM candidates
                WHERE NOT has_exact OR name_key = %s
                ORDER BY decision_on DESC NULLS LAST, decision_number
                LIMIT 50;
                """,
                (normalized_name, normalized_name, normalized_name)
            )

            records = [
                dict(row)
                for row in cursor.fetchall()
            ]

            for record in records:
                record["名稱比對類型"] = (
                    classify_company_match(
                        company_name,
                        record.get(
                            "事業單位名稱或負責人"
                        )
                    )
                )

            return records

    finally:
        conn.close()


if __name__ == "__main__":
    test_connection()

    company_name = input("請輸入企業名稱：")
    results = search_company_violations(company_name)

    print(f"\n本次查詢取得 {len(results)} 筆紀錄\n")

    for row in results:
        print(row)
        print("-" * 50)
