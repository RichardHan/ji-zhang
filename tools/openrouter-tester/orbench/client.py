"""OpenRouter 呼叫（只用標準函式庫）。串流量首字延遲、總時間與每秒 token。"""
import json
import os
import socket
import time
import urllib.error
import urllib.request

BASE_URL = os.environ.get("OPENROUTER_BASE_URL", "https://openrouter.ai/api/v1").rstrip("/")
HEADERS = {
    "HTTP-Referer": "https://github.com/RichardHan/ji-zhang",
    "X-Title": "ji-zhang openrouter-tester",
}


def _request(path, api_key=None, body=None, timeout=30):
    headers = dict(HEADERS)
    if api_key:
        headers["Authorization"] = f"Bearer {api_key}"
    data = None
    if body is not None:
        headers["Content-Type"] = "application/json"
        data = json.dumps(body).encode()
    req = urllib.request.Request(BASE_URL + path, data=data, headers=headers, method="POST" if data else "GET")
    return urllib.request.urlopen(req, timeout=timeout)


def list_models():
    with _request("/models", timeout=60) as r:
        return json.load(r)["data"]


def key_info(api_key):
    """回傳 free_model_daily_requests（used/limit/remaining）等；拿不到就回 None。"""
    try:
        with _request("/key", api_key=api_key, timeout=30) as r:
            return json.load(r).get("data")
    except Exception:  # noqa: BLE001 - 查額度失敗不該讓整輪停掉
        return None


def _error_kind(status, message):
    m = (message or "").lower()
    if status == 429:
        if "per-day" in m or "per day" in m or "daily" in m or "free-models-per-day" in m:
            return "daily_limit"
        return "rate_limited"
    if status == 402:
        return "payment_required"
    if status in (404,) or "no endpoints" in m:
        return "unavailable"
    if status and status >= 500:
        return "server_error"
    return "http_error"


def chat(api_key, model, messages, json_mode=True, timeout=90, max_tokens=1200):
    """送一次串流請求。永遠回傳 dict，不丟例外。"""
    body = {
        "model": model,
        "messages": messages,
        "temperature": 0.2,
        "max_tokens": max_tokens,
        "stream": True,
        "usage": {"include": True},
    }
    if json_mode:
        body["response_format"] = {"type": "json_object"}
    res = {
        "ok": False, "status": None, "error": None, "error_kind": None,
        "ttft_ms": None, "first_token_ms": None, "total_ms": None,
        "content": "", "completion_tokens": None, "prompt_tokens": None,
        "model_used": None, "provider": None, "json_mode": json_mode,
    }
    t0 = time.monotonic()
    try:
        with _request("/chat/completions", api_key=api_key, body=body, timeout=timeout) as r:
            res["status"] = r.status
            parts = []
            for raw in r:
                line = raw.decode("utf-8", "replace").strip()
                if not line.startswith("data:"):
                    continue  # 空行或 ": OPENROUTER PROCESSING" 心跳
                payload = line[5:].strip()
                if payload == "[DONE]":
                    break
                try:
                    chunk = json.loads(payload)
                except json.JSONDecodeError:
                    continue
                if chunk.get("error"):
                    err = chunk["error"]
                    res["error"] = str(err.get("message", err))[:300]
                    res["error_kind"] = _error_kind(err.get("code") if isinstance(err.get("code"), int) else None, res["error"])
                    break
                res["model_used"] = chunk.get("model") or res["model_used"]
                res["provider"] = chunk.get("provider") or res["provider"]
                for choice in chunk.get("choices") or []:
                    delta = choice.get("delta") or {}
                    now_ms = (time.monotonic() - t0) * 1000
                    if (delta.get("reasoning") or delta.get("content")) and res["first_token_ms"] is None:
                        res["first_token_ms"] = round(now_ms)
                    if delta.get("content"):
                        if res["ttft_ms"] is None:
                            res["ttft_ms"] = round(now_ms)
                        parts.append(delta["content"])
                usage = chunk.get("usage")
                if usage:
                    res["completion_tokens"] = usage.get("completion_tokens")
                    res["prompt_tokens"] = usage.get("prompt_tokens")
            res["content"] = "".join(parts)
    except urllib.error.HTTPError as e:
        res["status"] = e.code
        try:
            msg = json.loads(e.read().decode("utf-8", "replace")).get("error", {})
            msg = msg.get("message", str(msg)) if isinstance(msg, dict) else str(msg)
        except Exception:  # noqa: BLE001
            msg = str(e)
        res["error"] = msg[:300]
        res["error_kind"] = _error_kind(e.code, msg)
    except (socket.timeout, TimeoutError):
        res["error"], res["error_kind"] = "timeout", "timeout"
    except Exception as e:  # noqa: BLE001
        res["error"], res["error_kind"] = f"{type(e).__name__}: {e}"[:300], "network"
    res["total_ms"] = round((time.monotonic() - t0) * 1000)
    if res["error"] is None:
        if res["content"].strip():
            res["ok"] = True
        else:
            res["error"], res["error_kind"] = "empty response", "empty"
    return res
