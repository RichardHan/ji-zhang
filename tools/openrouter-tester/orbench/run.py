"""每小時跑一輪：選模型 → 打 API → 評分 → 寫歷史 → 重算排行。

用法：
  OPENROUTER_API_KEY=... python -m orbench.run --out ../results/openrouter
  python -m orbench.run --out /tmp/x --mock      # 不連網，用假資料驗證流程
環境變數（都可不設）：
  BENCH_MAX_REQUESTS     每輪最多幾次請求（預設 60）
  BENCH_RESERVE_RATIO    每天保留給手機 App 的比例（預設 0.3）
  BENCH_MAX_MINUTES      每輪最長幾分鐘就不再開新請求（預設 20）
  BENCH_WINDOW_HOURS     排行統計最近幾小時（預設 72）
  BENCH_MIN_SAMPLES      幾次樣本以上才排名（預設 3）
"""
import argparse
import hashlib
import json
import os
import sys
import time
from datetime import datetime, timedelta, timezone
from pathlib import Path

from . import aggregate, cases as cases_mod, client, plan, scoring

MIN_INTERVAL_S = 3.5  # 免費模型每分鐘 20 次，間隔 3.5 秒約 17 次，留點餘裕
HISTORY_DAYS = 30


def env_num(name, default, cast=float):
    try:
        return cast(os.environ.get(name, default))
    except ValueError:
        return default


def load_history(hist_dir, now):
    records = []
    for i in range(HISTORY_DAYS):
        day = (now - timedelta(days=i)).strftime("%Y-%m-%d")
        p = hist_dir / f"{day}.jsonl"
        if p.exists():
            for line in p.read_text(encoding="utf-8").splitlines():
                if line.strip():
                    records.append(json.loads(line))
    return records


def prune_history(hist_dir, now):
    cutoff = (now - timedelta(days=HISTORY_DAYS)).strftime("%Y-%m-%d")
    for p in hist_dir.glob("*.jsonl"):
        if p.stem < cutoff:
            p.unlink()


class MockClient:
    """離線測試用：依模型名稱決定穩定的假表現。"""

    def __init__(self):
        self.models = [
            {"id": "acme/fast-vision:free", "name": "Fast Vision", "pricing": {"prompt": "0", "completion": "0"},
             "architecture": {"input_modalities": ["text", "image"], "output_modalities": ["text"]}, "context_length": 32768},
            {"id": "acme/careful-text:free", "name": "Careful Text", "pricing": {"prompt": "0", "completion": "0"},
             "architecture": {"input_modalities": ["text"], "output_modalities": ["text"]}, "context_length": 131072},
            {"id": "acme/flaky:free", "name": "Flaky", "pricing": {"prompt": "0", "completion": "0"},
             "architecture": {"input_modalities": ["text"], "output_modalities": ["text"]}, "context_length": 8192},
            {"id": "acme/paid", "name": "Paid", "pricing": {"prompt": "0.000001", "completion": "0.000002"},
             "architecture": {"input_modalities": ["text"], "output_modalities": ["text"]}},
        ]
        self.n = 0

    def list_models(self):
        return self.models

    def key_info(self, _key):
        return {"free_model_daily_requests": {"used": 100, "limit": 1000, "remaining": 900}}

    def chat(self, _key, model, messages, json_mode=True, **_):
        self.n += 1
        exp = messages[-1].get("_expected")
        h = int(hashlib.md5(f"{model}{self.n}{time.time_ns()}".encode()).hexdigest(), 16)
        if "flaky" in model and h % 2:
            return {"ok": False, "status": 429, "error": "upstream rate limited", "error_kind": "rate_limited",
                    "ttft_ms": None, "first_token_ms": None, "total_ms": 900, "content": "", "completion_tokens": None,
                    "json_mode": json_mode, "model_used": None, "provider": None}
        if exp["mode"] == "total":
            tx = [{"amount": exp["total"], "currency": exp["currency"], "date": exp["date"],
                   "category": exp["category"][0], "type": "支出", "account": ""}]
            if "careful" not in model and exp["currency"] != "TWD" and h % 3 == 0:
                tx[0]["currency"] = "TWD"  # 模擬把外幣誤記成台幣
        else:
            tx = []
            for e in exp["transactions"]:
                d = e["date"][0] if isinstance(e["date"], list) else e["date"]
                c = e["category"][0] if isinstance(e["category"], list) else e["category"]
                tx.append({"amount": e["amount"], "currency": e["currency"], "date": d, "category": c,
                           "type": e["type"], "account": e.get("account", "")})
        fast = "fast" in model
        return {"ok": True, "status": 200, "error": None, "error_kind": None,
                "ttft_ms": 400 if fast else 2500, "first_token_ms": 400 if fast else 1200,
                "total_ms": 1500 if fast else 9000, "content": "```json\n" + json.dumps({"transactions": tx}, ensure_ascii=False) + "\n```",
                "completion_tokens": 60, "prompt_tokens": 500, "json_mode": json_mode, "model_used": model, "provider": "Mock"}


class LiveClient:
    def list_models(self):
        return client.list_models()

    def key_info(self, key):
        return client.key_info(key)

    def chat(self, key, model, messages, json_mode=True, **kw):
        clean = [{k: v for k, v in m.items() if not k.startswith("_")} for m in messages]
        return client.chat(key, model, clean, json_mode=json_mode, **kw)


def main(argv=None):
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", required=True, help="結果資料夾，例如 bench-results 分支裡的 openrouter/")
    ap.add_argument("--mock", action="store_true", help="不連網，用假模型驗證流程")
    ap.add_argument("--max-requests", type=int, help="覆寫這一輪最多幾次請求")
    ap.add_argument("--no-sleep", action="store_true", help="測試用：請求之間不等待")
    args = ap.parse_args(argv)

    out = Path(args.out)
    hist_dir = out / "history"
    hist_dir.mkdir(parents=True, exist_ok=True)
    now = datetime.now(timezone.utc)

    api = MockClient() if args.mock else LiveClient()
    key = "mock" if args.mock else os.environ.get("OPENROUTER_API_KEY", "").strip()
    if not key:
        print("缺少 OPENROUTER_API_KEY（請在 repo 的 Settings → Secrets and variables → Actions 新增）", file=sys.stderr)
        return 2

    state_path = out / "state.json"
    state = json.loads(state_path.read_text(encoding="utf-8")) if state_path.exists() else {}

    try:
        models = plan.free_models(api.list_models())
    except Exception as e:  # noqa: BLE001
        print(f"抓不到模型清單：{e}", file=sys.stderr)
        return 1
    all_cases = cases_mod.load_cases()

    max_req = args.max_requests or env_num("BENCH_MAX_REQUESTS", 60, int)
    budget, run_info = plan.request_budget(
        api.key_info(key), now=now,
        reserve_ratio=env_num("BENCH_RESERVE_RATIO", 0.3), max_per_run=max_req)
    jobs = plan.pick_jobs(models, all_cases, state, budget,
                          max_per_model=min(4, max(2, -(-budget // max(1, len(models))))))
    print(f"免費模型 {len(models)} 個；今日額度 {run_info.get('daily_remaining_before')}/{run_info.get('daily_limit')}；"
          f"這輪預算 {budget} 次，排了 {len(jobs)} 個測試")

    deadline = time.monotonic() + env_num("BENCH_MAX_MINUTES", 20) * 60
    used = 0
    stopped = None
    new_records = []
    last_start = 0.0

    def wait_turn():
        nonlocal last_start
        if not args.no_sleep:
            gap = MIN_INTERVAL_S - (time.monotonic() - last_start)
            if gap > 0:
                time.sleep(gap)
        last_start = time.monotonic()

    for model, case in jobs:
        if used >= budget:
            break
        if time.monotonic() > deadline:
            stopped = "time_limit"
            break
        msgs = [dict(m) for m in case["messages"]]
        msgs[-1]["_expected"] = case["expected"]  # 只給 MockClient 用，送出前會拿掉
        wait_turn()
        res = api.chat(key, model["id"], msgs, json_mode=True)
        used += 1
        # 和 App 一樣：JSON 模式被拒（非 429）就不帶 response_format 再試一次
        if not res["ok"] and res["error_kind"] in ("http_error",) and used < budget:
            wait_turn()
            res = api.chat(key, model["id"], msgs, json_mode=False)
            used += 1
        rec = {
            "ts": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
            "model": model["id"], "case": case["id"], "kind": case["kind"],
            "ok": res["ok"], "status": res["status"], "error_kind": res["error_kind"],
            "error": res["error"], "json_mode": res["json_mode"],
            "ttft_ms": res["ttft_ms"], "first_token_ms": res["first_token_ms"], "total_ms": res["total_ms"],
            "completion_tokens": res["completion_tokens"], "model_used": res["model_used"], "provider": res["provider"],
            "foreign": bool(scoring.expected_currencies(case["expected"]) - {"TWD"}),
        }
        if res["ok"]:
            sc = scoring.score(res["content"], case["expected"])
            rec.update({"score": sc["score"], "json_valid": sc["json_valid"], "amount_ok": sc["amount_ok"],
                        "currency_ok": sc["currency_ok"],
                        "wrong": sorted(k for k, v in sc["fields"].items() if not v)})
            if not sc["json_valid"]:
                rec["sample"] = res["content"][:200]
        state["models"][model["id"]]["last_tested"] = rec["ts"]
        new_records.append(rec)
        flag = "OK " if res["ok"] else "ERR"
        print(f"{flag} {model['id']:<55} {case['id']:<28} {res['total_ms']}ms score={rec.get('score')} {res['error_kind'] or ''}")
        if res["error_kind"] == "daily_limit":
            stopped = "daily_limit"
            break

    day_file = hist_dir / f"{now.strftime('%Y-%m-%d')}.jsonl"
    with day_file.open("a", encoding="utf-8") as f:
        for r in new_records:
            f.write(json.dumps(r, ensure_ascii=False) + "\n")
    prune_history(hist_dir, now)

    run_info.update({"requests_made": used, "budget": budget, "tests_recorded": len(new_records), "stopped": stopped})
    state["updated_at"] = now.strftime("%Y-%m-%dT%H:%M:%SZ")
    state["models"] = {k: v for k, v in state.get("models", {}).items() if k in {m["id"] for m in models}}
    state_path.write_text(json.dumps(state, ensure_ascii=False, indent=1, sort_keys=True), encoding="utf-8")

    latest = aggregate.build_latest(
        load_history(hist_dir, now), models, now=datetime.now(timezone.utc),
        window_hours=env_num("BENCH_WINDOW_HOURS", 72, int), min_samples=env_num("BENCH_MIN_SAMPLES", 3, int),
        run_info=run_info)
    (out / "latest.json").write_text(json.dumps(latest, ensure_ascii=False, indent=1), encoding="utf-8")
    (out / "latest.md").write_text(aggregate.render_markdown(latest), encoding="utf-8")
    print(f"建議 文字={latest['recommended']['text']} 看圖={latest['recommended']['vision']}（{latest['status']}）")
    return 0


if __name__ == "__main__":
    sys.exit(main())
