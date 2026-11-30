import os
import psycopg2
from psycopg2.extras import RealDictCursor
from dotenv import load_dotenv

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
                SELECT *
                FROM public.labor_standards_violations
                WHERE STRPOS(
                    regexp_replace(
                        replace(
                            normalize(
                                "事業單位名稱或負責人",
                                NFKC
                            ),
                            '台',
                            '臺'
                        ),
                        '[[:space:]]+',
                        '',
                        'g'
                    ),
                    %s
                ) > 0
                ORDER BY id DESC
                LIMIT 50;
                """,
                (normalized_name,)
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
