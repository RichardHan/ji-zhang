import json
import unittest

from orbench import scoring

TOTAL = {"mode": "total", "total": 549, "currency": "JPY", "date": "2026-12-10", "category": ["餐飲"], "type": "支出"}


def tx(**kw):
    base = {"date": "2026-12-10", "amount": 549, "currency": "JPY", "category": "餐飲", "account": "", "note": "ローソン", "type": "支出"}
    base.update(kw)
    return json.dumps({"transactions": [base]}, ensure_ascii=False)


class ScoringTest(unittest.TestCase):
    def test_perfect(self):
        r = scoring.score(tx(), TOTAL)
        self.assertEqual(r["score"], 1.0)
        self.assertTrue(r["currency_ok"])

    def test_yen_recorded_as_twd(self):
        r = scoring.score(tx(currency="TWD"), TOTAL)
        self.assertFalse(r["currency_ok"])
        self.assertLess(r["score"], 1.0)

    def test_cash_tendered_is_wrong_amount(self):
        self.assertFalse(scoring.score(tx(amount=1000), TOTAL)["amount_ok"])

    def test_split_items_summing_to_total(self):
        items = [{"date": "2026-12-10", "amount": a, "currency": "JPY", "category": "餐飲", "type": "支出"} for a in (160, 151, 238)]
        r = scoring.score(json.dumps({"transactions": items}), TOTAL)
        self.assertTrue(r["amount_ok"])

    def test_fenced_and_string_amounts(self):
        content = "好的：\n```json\n" + tx(amount="1,490", currency="twd", date="2026/12/2") + "\n```"
        exp = dict(TOTAL, total=1490, currency="TWD", date="2026-12-02")
        r = scoring.score(content, exp)
        self.assertTrue(r["amount_ok"] and r["currency_ok"])
        self.assertTrue(r["fields"]["date"])

    def test_euro_decimal_comma(self):
        exp = dict(TOTAL, total=10.5, currency="EUR", date="2026-12-03")
        self.assertTrue(scoring.score(tx(amount="10,50", currency="EUR", date="2026-12-03"), exp)["amount_ok"])

    def test_not_json(self):
        r = scoring.score("抱歉，我看不清楚", TOTAL)
        self.assertFalse(r["json_valid"])
        self.assertEqual(r["score"], 0.0)

    def test_list_mode_two_transactions(self):
        exp = {"mode": "list", "transactions": [
            {"amount": 350, "currency": "TWD", "date": "2026-12-12", "category": ["餐飲"], "type": "支出"},
            {"amount": 180, "currency": "TWD", "date": "2026-12-12", "category": ["交通"], "type": "支出"}]}
        good = {"transactions": [
            {"date": "2026-12-12", "amount": 180, "currency": "TWD", "category": "交通", "type": "支出"},
            {"date": "2026-12-12", "amount": 350, "currency": "TWD", "category": "餐飲", "type": "支出"}]}
        self.assertEqual(scoring.score(json.dumps(good, ensure_ascii=False), exp)["score"], 1.0)
        one = {"transactions": [{"date": "2026-12-12", "amount": 530, "currency": "TWD", "category": "餐飲", "type": "支出"}]}
        r = scoring.score(json.dumps(one, ensure_ascii=False), exp)
        self.assertFalse(r["amount_ok"])
        self.assertLess(r["score"], 0.5)


if __name__ == "__main__":
    unittest.main()
