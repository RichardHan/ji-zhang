"""讀測試集，展開成可送出的測試案例。"""
import base64
import json
from pathlib import Path

from . import prompts

ROOT = Path(__file__).resolve().parent.parent
TESTSET = ROOT / "testset"


def load_cases(path: Path = TESTSET / "cases.json"):
    data = json.loads(path.read_text(encoding="utf-8"))
    today = data["today"]
    receipts = {r["id"]: r for r in data["receipts"]}
    out = []
    for c in data["cases"]:
        case = {"id": c["id"], "kind": c["kind"], "today": today}
        system = prompts.text_system_prompt(today) if c["prompt"] == "text" else prompts.vision_system_prompt(today)
        receipt = receipts.get(c.get("receipt", ""))
        if c.get("expected_from_receipt"):
            case["expected"] = {
                "mode": "total",
                "total": receipt["total"],
                "currency": receipt["currency"],
                "date": receipt["date"],
                "category": receipt["category"],
                "type": "支出",
            }
        else:
            case["expected"] = {"mode": "list", "transactions": c["expected"]["transactions"]}
        if c["kind"] == "image":
            img = (TESTSET / "images" / f"{receipt['id']}.jpg").read_bytes()
            url = "data:image/jpeg;base64," + base64.b64encode(img).decode()
            user = [
                {"type": "text", "text": "請辨識這張收據並記帳。"},
                {"type": "image_url", "image_url": {"url": url}},
            ]
        elif receipt:
            user = c.get("input_prefix", "") + "\n".join(receipt["lines"])
        else:
            user = c["input"]
        case["messages"] = [{"role": "system", "content": system}, {"role": "user", "content": user}]
        out.append(case)
    return out
