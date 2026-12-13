import json
import tempfile
import unittest
from pathlib import Path

from orbench import cases, run


class EndToEndTest(unittest.TestCase):
    def test_cases_load(self):
        cs = cases.load_cases()
        self.assertGreaterEqual(len([c for c in cs if c["kind"] == "image"]), 5)
        self.assertTrue(any(c["expected"].get("currency") == "JPY" for c in cs))

    def test_mock_runs_write_latest(self):
        with tempfile.TemporaryDirectory() as d:
            for _ in range(4):
                self.assertEqual(run.main(["--out", d, "--mock", "--no-sleep", "--max-requests", "12"]), 0)
            latest = json.loads((Path(d) / "latest.json").read_text(encoding="utf-8"))
            self.assertEqual(latest["schema_version"], 1)
            self.assertIn(latest["status"], ("ok", "warming_up"))
            ids = {m["id"] for m in latest["models"]}
            self.assertNotIn("acme/paid", ids)
            self.assertIsNotNone(latest["recommended"]["text"])
            self.assertTrue((Path(d) / "latest.md").exists())


if __name__ == "__main__":
    unittest.main()
