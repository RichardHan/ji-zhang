import unittest
from datetime import datetime, timezone

from orbench import plan
from orbench.cases import load_cases


def key(remaining, limit):
    return {"free_model_daily_requests": {"used": limit - remaining, "limit": limit, "remaining": remaining}}


class BudgetTest(unittest.TestCase):
    def test_small_tier_spreads_thin(self):
        b, info = plan.request_budget(key(50, 50), now=datetime(2026, 12, 13, 0, 5, tzinfo=timezone.utc))
        self.assertEqual(info["reserve_for_app"], 15)
        self.assertEqual(b, 1)  # (50-15)/24

    def test_big_tier(self):
        b, _ = plan.request_budget(key(1000, 1000), now=datetime(2026, 12, 13, 0, 5, tzinfo=timezone.utc))
        self.assertEqual(b, 29)  # (1000-300)/24

    def test_reserve_protected_late_in_day(self):
        b, _ = plan.request_budget(key(250, 1000), now=datetime(2026, 12, 13, 23, 5, tzinfo=timezone.utc))
        self.assertEqual(b, 0)

    def test_cap_and_unknown(self):
        b, _ = plan.request_budget(key(1000, 1000), now=datetime(2026, 12, 13, 23, 5, tzinfo=timezone.utc), max_per_run=60)
        self.assertEqual(b, 60)
        b, info = plan.request_budget(None)
        self.assertEqual(b, 8)
        self.assertIn("note", info)


class PickTest(unittest.TestCase):
    def setUp(self):
        self.cases = load_cases()
        self.models = [{"id": "a:free", "vision": False}, {"id": "b:free", "vision": True}, {"id": "c:free", "vision": False}]

    def test_oldest_first_and_rotation(self):
        state = {"models": {"a:free": {"last_tested": "2026-12-13T05:00:00Z", "cursor": 0},
                            "b:free": {"last_tested": "2026-12-13T06:00:00Z", "cursor": 0}}}
        jobs = plan.pick_jobs(self.models, self.cases, state, budget=2)
        self.assertEqual([m["id"] for m, _ in jobs], ["c:free", "a:free"])  # 沒測過的優先
        jobs = plan.pick_jobs(self.models, self.cases, state, budget=6, max_per_model=2)
        self.assertEqual(len(jobs), 6)

    def test_vision_model_gets_images(self):
        state = {}
        jobs = plan.pick_jobs([self.models[1]], self.cases, state, budget=4, max_per_model=4)
        kinds = [c["kind"] for _, c in jobs]
        self.assertEqual(kinds, ["text", "image", "text", "image"])
        text_only = plan.pick_jobs([self.models[0]], self.cases, {}, budget=3, max_per_model=3)
        self.assertTrue(all(c["kind"] == "text" for _, c in text_only))

    def test_free_filter(self):
        raw = [{"id": "x:free", "pricing": {"prompt": "0", "completion": "0"}},
               {"id": "y:free", "pricing": {"prompt": "0.1", "completion": "0"}},
               {"id": "z", "pricing": {"prompt": "0", "completion": "0"}},
               {"id": "img:free", "pricing": {}, "architecture": {"output_modalities": ["image"]}}]
        self.assertEqual([m["id"] for m in plan.free_models(raw)], ["x:free"])


if __name__ == "__main__":
    unittest.main()
