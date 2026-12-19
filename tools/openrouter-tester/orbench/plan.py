"""這一輪要打幾次、測哪些模型。"""
import math
from datetime import datetime, timezone


def free_models(raw_models):
    """OpenRouter 模型清單 → 免費、可輸出文字的模型（與 App 的判斷一致：id 以 :free 結尾且價格為 0）。"""
    out = []
    for m in raw_models:
        mid = str(m.get("id", ""))
        if not mid.endswith(":free"):
            continue
        pricing = m.get("pricing") or {}
        try:
            if float(pricing.get("prompt") or 0) != 0 or float(pricing.get("completion") or 0) != 0:
                continue
        except (TypeError, ValueError):
            continue
        arch = m.get("architecture") or {}
        outputs = [str(x).lower() for x in arch.get("output_modalities") or ["text"]]
        if "text" not in outputs:
            continue
        inputs = [str(x).lower() for x in arch.get("input_modalities") or ["text"]]
        out.append({
            "id": mid,
            "name": m.get("name") or mid,
            "vision": "image" in inputs,
            "context_length": m.get("context_length"),
        })
    return sorted(out, key=lambda x: x["id"])


def request_budget(key_data, now=None, reserve_ratio=0.3, reserve_min=5, max_per_run=60, unknown_budget=8):
    """依今天（UTC 日，台灣早上 8 點重置）剩下的免費次數，平均分給今天剩下的每小時。

    保留 reserve_ratio 給手機 App 自己用：額度是整個帳號共用，多開金鑰也一樣。
    回傳 (budget, info)。
    """
    now = now or datetime.now(timezone.utc)
    runs_left = 24 - now.hour  # 含這一輪
    daily = (key_data or {}).get("free_model_daily_requests") or {}
    remaining, limit = daily.get("remaining"), daily.get("limit")
    info = {"daily_limit": limit, "daily_remaining_before": remaining, "runs_left_today": runs_left}
    if not isinstance(remaining, (int, float)) or not isinstance(limit, (int, float)):
        info["note"] = "查不到今日額度，用保守值"
        return min(unknown_budget, max_per_run), info
    reserve = max(reserve_min, math.ceil(limit * reserve_ratio))
    info["reserve_for_app"] = reserve
    budget = max(0, math.floor((remaining - reserve) / runs_left))
    return min(budget, max_per_run), info


def pick_jobs(models, cases, state, budget, max_per_model=2):
    """輪流測：最久沒測的模型先測；每個模型照游標輪替測試案例。

    文字模型只跑文字題；看圖模型交錯跑文字題與圖片題，兩種排行都會有樣本。
    回傳 [(model, case)]，並更新 state 裡的游標與時間（由呼叫端寫回）。
    """
    text_cases = [c for c in cases if c["kind"] == "text"]
    image_cases = [c for c in cases if c["kind"] == "image"]
    seen = state.setdefault("models", {})

    def case_list(m):
        if not m["vision"]:
            return text_cases
        mixed = []
        for i in range(max(len(text_cases), len(image_cases))):
            if i < len(text_cases):
                mixed.append(text_cases[i])
            if i < len(image_cases):
                mixed.append(image_cases[i])
        return mixed

    order = sorted(models, key=lambda m: (seen.get(m["id"], {}).get("last_tested") or "", m["id"]))
    jobs = []
    for round_no in range(max_per_model):
        for m in order:
            if len(jobs) >= budget:
                return jobs
            st = seen.setdefault(m["id"], {"cursor": 0})
            lst = case_list(m)
            if not lst:
                continue
            jobs.append((m, lst[st.get("cursor", 0) % len(lst)]))
            st["cursor"] = st.get("cursor", 0) + 1
    return jobs
