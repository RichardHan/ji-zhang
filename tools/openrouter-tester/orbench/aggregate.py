"""把歷史紀錄整理成排行與建議（latest.json）。"""
import statistics
from datetime import datetime, timedelta, timezone

SCHEMA_VERSION = 1
TAIPEI = timezone(timedelta(hours=8))


def _median(xs):
    xs = [x for x in xs if isinstance(x, (int, float))]
    return round(statistics.median(xs), 1) if xs else None


def _parse_ts(s):
    return datetime.fromisoformat(s.replace("Z", "+00:00"))


def speed_score(total_ms):
    if total_ms is None:
        return 0.0
    s = total_ms / 1000
    return max(0.0, min(1.0, 1 - (s - 3) / 37))  # 3 秒內滿分，40 秒以上 0 分


def stats_for(records):
    n = len(records)
    ok = [r for r in records if r["ok"]]
    scored = [r for r in ok if r.get("score") is not None]
    foreign = [r for r in scored if r.get("foreign")]

    def mean(xs):
        return round(sum(xs) / len(xs), 4) if xs else None

    tps = []
    for r in ok:
        if r.get("completion_tokens") and r.get("total_ms") and r.get("ttft_ms") is not None:
            gen_ms = r["total_ms"] - (r.get("first_token_ms") or r["ttft_ms"])
            if gen_ms > 0:
                tps.append(r["completion_tokens"] / (gen_ms / 1000))
    errors = {}
    for r in records:
        if not r["ok"]:
            errors[r.get("error_kind") or "unknown"] = errors.get(r.get("error_kind") or "unknown", 0) + 1
    return {
        "samples": n,
        "availability": round(len(ok) / n, 4) if n else None,
        "accuracy": mean([r["score"] for r in scored]),
        "json_valid_rate": mean([1.0 if r.get("json_valid") else 0.0 for r in scored]),
        "amount_accuracy": mean([1.0 if r.get("amount_ok") else 0.0 for r in scored]),
        "currency_accuracy": mean([1.0 if r.get("currency_ok") else 0.0 for r in scored]),
        "foreign_currency_accuracy": mean([1.0 if r.get("currency_ok") else 0.0 for r in foreign]),
        "ttft_ms_p50": _median([r.get("ttft_ms") for r in ok]),
        "total_ms_p50": _median([r.get("total_ms") for r in ok]),
        "tokens_per_sec_p50": _median(tps),
        "errors": errors,
    }


def composite(st):
    if not st["samples"] or st["accuracy"] is None:
        return 0.0
    return round(0.55 * st["accuracy"] + 0.30 * st["availability"] + 0.15 * speed_score(st["total_ms_p50"]), 4)


def eligible(st, min_samples, min_availability=0.5, min_accuracy=0.6):
    if st["samples"] < min_samples or st["accuracy"] is None:
        return False
    if st["availability"] < min_availability or st["accuracy"] < min_accuracy:
        return False
    if st["foreign_currency_accuracy"] is not None and st["foreign_currency_accuracy"] < 0.5:
        return False  # 外幣常記成台幣的模型不推薦
    return True


def build_latest(records, models, now=None, window_hours=72, min_samples=3, run_info=None, fallbacks_n=4):
    now = now or datetime.now(timezone.utc)
    cutoff = now - timedelta(hours=window_hours)
    recent = [r for r in records if _parse_ts(r["ts"]) >= cutoff]
    listed = {m["id"]: m for m in models}
    by = {}
    last = {}
    for r in recent:
        by.setdefault((r["model"], r["kind"]), []).append(r)
    for r in records:
        if r["model"] in listed:
            prev = last.get(r["model"])
            if prev is None or r["ts"] > prev["ts"]:
                last[r["model"]] = r

    out_models = []
    for mid, m in listed.items():
        entry = {"id": mid, "name": m["name"], "vision": m["vision"], "context_length": m.get("context_length")}
        for kind in ("text", "image"):
            st = stats_for(by.get((mid, kind), []))
            st["score"] = composite(st)
            st["eligible"] = eligible(st, min_samples)
            entry[kind] = st
        lr = last.get(mid)
        entry["last_tested_at"] = lr["ts"] if lr else None
        entry["last_ok"] = lr["ok"] if lr else None
        entry["last_error"] = None if not lr or lr["ok"] else lr.get("error_kind")
        out_models.append(entry)

    def ranking(kind):
        pool = [e for e in out_models if e[kind]["eligible"] and (kind == "text" or e["vision"])]
        return sorted(pool, key=lambda e: (-e[kind]["score"], e[kind]["total_ms_p50"] or 1e9, e["id"]))

    def provisional(kind):
        pool = [e for e in out_models if e[kind]["samples"] and (kind == "text" or e["vision"])]
        return [e["id"] for e in sorted(pool, key=lambda e: (-e[kind]["score"], e["id"]))[:5]]

    rec, fb, ranks = {}, {}, {}
    for kind, label in (("text", "text"), ("image", "vision")):
        r = ranking(kind)
        for i, e in enumerate(r, 1):
            ranks[(e["id"], kind)] = i
        rec[label] = r[0]["id"] if r else None
        fb[label] = [e["id"] for e in r[1:1 + fallbacks_n]]
        if not r:
            fb[label + "_provisional"] = provisional(kind)
    for e in out_models:
        e["text"]["rank"] = ranks.get((e["id"], "text"))
        e["image"]["rank"] = ranks.get((e["id"], "image"))
    out_models.sort(key=lambda e: (e["text"]["rank"] or 9999, -e["text"]["score"], e["id"]))

    return {
        "schema_version": SCHEMA_VERSION,
        "generated_at": now.strftime("%Y-%m-%dT%H:%M:%SZ"),
        "generated_at_taipei": now.astimezone(TAIPEI).strftime("%Y-%m-%d %H:%M"),
        "window_hours": window_hours,
        "min_samples": min_samples,
        "status": "ok" if rec["text"] or rec["vision"] else "warming_up",
        "recommended": rec,
        "fallbacks": fb,
        "free_model_count": len(out_models),
        "run": run_info or {},
        "models": out_models,
    }


def render_markdown(latest):
    def pct(v):
        return "-" if v is None else f"{v * 100:.0f}%"

    def sec(v):
        return "-" if v is None else f"{v / 1000:.1f}s"

    lines = [
        "# OpenRouter 免費模型排行（拾帳記帳抽取）",
        "",
        f"更新：{latest['generated_at_taipei']}（台灣時間），統計最近 {latest['window_hours']} 小時，"
        f"至少 {latest['min_samples']} 次樣本才排名。",
        "",
        f"- 文字建議：`{latest['recommended']['text'] or '樣本還不夠'}`，備援：{', '.join(latest['fallbacks']['text']) or '-'}",
        f"- 看圖建議：`{latest['recommended']['vision'] or '樣本還不夠'}`，備援：{', '.join(latest['fallbacks']['vision']) or '-'}",
        "",
    ]
    for kind, title in (("text", "文字（一句話記帳、OCR 文字）"), ("image", "看圖（收據照片）")):
        rows = [m for m in latest["models"] if m[kind]["samples"] and (kind == "text" or m["vision"])]
        rows.sort(key=lambda m: (m[kind]["rank"] or 9999, -m[kind]["score"]))
        lines += [f"## {title}", "", "| 排名 | 模型 | 綜合 | 準確 | 外幣 | 可用率 | 首字 | 總時間 | tok/s | 樣本 |",
                  "|---|---|---|---|---|---|---|---|---|---|"]
        for m in rows:
            s = m[kind]
            lines.append(
                f"| {s['rank'] or '-'} | `{m['id']}` | {s['score']:.2f} | {pct(s['accuracy'])} | {pct(s['foreign_currency_accuracy'])} "
                f"| {pct(s['availability'])} | {sec(s['ttft_ms_p50'])} | {sec(s['total_ms_p50'])} "
                f"| {s['tokens_per_sec_p50'] or '-'} | {s['samples']} |")
        lines.append("")
    return "\n".join(lines)
