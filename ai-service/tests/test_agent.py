"""不需要資料庫與金鑰：python -m unittest discover -s tests"""
import json
import os
import unittest
from unittest.mock import patch

from fastapi.testclient import TestClient

import agent
import main
from company_service import extract_company_name

ROW = {"事業單位名稱或負責人": "測試股份有限公司", "處分日期": "2025-06-01", "處分字號": "測字第1號",
       "違法法規法條": "勞動基準法第24條", "違反法規內容": "未給付加班費", "罰鍰金額": "20000"}


@patch.dict(os.environ, {"OPENAI_API_KEY": ""})
@patch.object(agent, "search_company_violations", lambda name: [ROW] if "測試" in name else [])
@patch.object(agent, "company_risk", lambda name: {"score": 15.0, "case_count": 1, "level": "低"})
class AgentTest(unittest.TestCase):
    def setUp(self):
        main._agent_calls.clear()
        self.client = TestClient(main.app)

    def test_company_names_drop_leading_verbs(self):
        self.assertEqual(agent.guess_companies("比較測試股份有限公司和乙有限公司", None), ["測試股份有限公司", "乙有限公司"])

    def test_brand_name_maps_to_legal_name(self):
        self.assertEqual(extract_company_name("康是美"), "統一生活事業股份有限公司")
        self.assertEqual(extract_company_name("全家租車股份有限公司"), "全家租車股份有限公司")

    def test_report_cites_source(self):
        result = agent.run_agent("幫我查測試股份有限公司")
        self.assertEqual(result["mode"], "rule")
        self.assertEqual(result["sources"][0]["number"], "測字第1號")

    def test_stream_sends_steps_then_result(self):
        response = self.client.post("/agent/stream", json={"goal": "幫我查測試股份有限公司"})
        events = [json.loads(line) for line in response.text.splitlines()]
        self.assertEqual([e["type"] for e in events[:2]], ["start", "step"])
        self.assertEqual(events[-1]["type"], "result")

    def test_rate_limit(self):
        codes = [self.client.post("/agent", json={"goal": "幫我查測試股份有限公司"}).status_code
                 for _ in range(main.AGENT_LIMIT_PER_MINUTE + 1)]
        self.assertEqual(codes[-1], 429)
        self.assertEqual(set(codes[:-1]), {200})


if __name__ == "__main__":
    unittest.main()
