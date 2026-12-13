"""把模型輸出和正確答案比對，算出 0..1 的分數。"""
import json
import re

DATE_FORMATS = [
    (re.compile(r"^(\d{4})[/.](\d{1,2})[/.](\d{1,2})$"), lambda m: (m[1], m[2], m[3])),
    (re.compile(r"^(\d{4})-(\d{1,2})-(\d{1,2})$"), lambda m: (m[1], m[2], m[3])),
]


def extract_json(text):
    """與 App 的 extractJson 相同邏輯：去掉 ``` 圍欄，取第一個 { 到最後一個 }。"""
    t = (text or "").strip()
    fenced = re.search(r"```(?:json)?\s*([\s\S]*?)```", t, re.I)
    raw = fenced.group(1).strip() if fenced else t
    start, end = raw.find("{"), raw.rfind("}")
    if start == -1 or end <= start:
        raise ValueError("not json")
    return json.loads(raw[start:end + 1])


def norm_amount(v):
    if isinstance(v, bool) or v is None:
        return None
    if isinstance(v, (int, float)):
        return float(v)
    s = re.sub(r"[^\d.,-]", "", str(v))
    if re.fullmatch(r"-?\d{1,3}(,\d{3})+(\.\d+)?", s):
        s = s.replace(",", "")
    elif re.fullmatch(r"-?\d+,\d{1,2}", s):
        s = s.replace(",", ".")
    try:
        return float(s)
    except ValueError:
        return None


def norm_date(v):
    s = str(v or "").strip()
    for rx, parts in DATE_FORMATS:
        m = rx.match(s)
        if m:
            y, mo, d = parts(m)
            return f"{int(y):04d}-{int(mo):02d}-{int(d):02d}"
    return s


def norm_tx(raw):
    if not isinstance(raw, dict):
        return None
    return {
        "amount": norm_amount(raw.get("amount")),
        "currency": str(raw.get("currency") or "").strip().upper(),
        "date": norm_date(raw.get("date")),
        "category": str(raw.get("category") or "").strip(),
        "type": str(raw.get("type") or "").strip(),
        "account": str(raw.get("account") or "").strip(),
    }


def _as_list(v):
    return v if isinstance(v, list) else [v]


def _amount_eq(a, b):
    return a is not None and b is not None and abs(a - b) < 0.011


def parse_transactions(content):
    data = extract_json(content)
    txs = data.get("transactions") if isinstance(data, dict) else None
    if isinstance(data, dict) and txs is None and "amount" in data:
        txs = [data]  # 有些模型直接回單筆物件
    if not isinstance(txs, list):
        raise ValueError("no transactions array")
    return [t for t in (norm_tx(x) for x in txs) if t]


def score(content, expected):
    """回傳 {score, json_valid, fields{name: bool}, amount_ok, currency_ok}。"""
    try:
        txs = parse_transactions(content)
    except Exception:  # noqa: BLE001
        return {"score": 0.0, "json_valid": False, "fields": {}, "amount_ok": False, "currency_ok": False}
    fields = {}
    if expected["mode"] == "total":
        total = sum(t["amount"] for t in txs if t["amount"] is not None) if txs else None
        has_null = any(t["amount"] is None for t in txs)
        fields["amount"] = bool(txs) and not has_null and _amount_eq(total, float(expected["total"]))
        fields["currency"] = bool(txs) and all(t["currency"] == expected["currency"] for t in txs)
        fields["date"] = bool(txs) and all(t["date"] == expected["date"] for t in txs)
        fields["category"] = bool(txs) and txs[0]["category"] in expected["category"]
        fields["type"] = bool(txs) and all(t["type"] in ("支出", "") for t in txs)
        amount_ok, currency_ok = fields["amount"], fields["currency"]
    else:
        exp = expected["transactions"]
        fields["count"] = len(txs) == len(exp)
        remaining = list(txs)
        amount_hits = currency_hits = 0
        for i, e in enumerate(exp):
            match = next((t for t in remaining if _amount_eq(t["amount"], float(e["amount"]))), None)
            if match is None and remaining:
                match = remaining[0]
            if match is not None:
                remaining.remove(match)
            m = match or {}
            fields[f"t{i}.amount"] = _amount_eq(m.get("amount"), float(e["amount"]))
            fields[f"t{i}.currency"] = m.get("currency") == e["currency"]
            fields[f"t{i}.date"] = m.get("date", None) in [norm_date(d) if d else "" for d in _as_list(e["date"])]
            fields[f"t{i}.category"] = m.get("category") in _as_list(e["category"])
            fields[f"t{i}.type"] = m.get("type") == e["type"]
            if "account" in e:
                fields[f"t{i}.account"] = m.get("account") == e["account"]
            amount_hits += fields[f"t{i}.amount"]
            currency_hits += fields[f"t{i}.currency"]
        amount_ok = fields["count"] and amount_hits == len(exp)
        currency_ok = currency_hits == len(exp)
    s = sum(fields.values()) / len(fields)
    return {"score": round(s, 4), "json_valid": True, "fields": fields, "amount_ok": amount_ok, "currency_ok": currency_ok}


def expected_currencies(expected):
    if expected["mode"] == "total":
        return {expected["currency"]}
    return {t["currency"] for t in expected["transactions"]}
