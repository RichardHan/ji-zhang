# OpenRouter 免費模型排行（拾帳記帳抽取）

更新：2026-12-17 09:05（台灣時間），統計最近 72 小時，至少 3 次樣本才排名。

- 文字建議：`nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free`，備援：nvidia/nemotron-3-ultra-550b-a55b:free, nvidia/nemotron-3.5-super-vl:free
- 看圖建議：`nvidia/nemotron-3.5-super-vl:free`，備援：-

## 文字（一句話記帳、OCR 文字）

| 排名 | 模型 | 綜合 | 準確 | 外幣 | 可用率 | 首字 | 總時間 | tok/s | 樣本 |
|---|---|---|---|---|---|---|---|---|---|
| 1 | `nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free` | 0.99 | 100% | 100% | 100% | 6.6s | 6.6s | 82.0 | 9 |
| 2 | `nvidia/nemotron-3-ultra-550b-a55b:free` | 0.98 | 100% | 100% | 100% | 6.1s | 7.5s | 42.7 | 19 |
| 3 | `nvidia/nemotron-3.5-super-vl:free` | 0.85 | 86% | 100% | 78% | 4.3s | 4.9s | 103.6 | 9 |
| - | `liquid/lfm-3-1.7b:free` | 0.76 | 100% | - | 21% | 3.6s | 3.9s | 272.1 | 19 |
| - | `z-ai/glm-5.3:free` | 0.75 | 100% | 100% | 18% | 1.9s | 2.6s | 68.5 | 17 |
| - | `google/gemma-4-26b-a4b-it:free` | 0.73 | 100% | - | 10% | 2.9s | 3.7s | 61.1 | 10 |
| - | `recursive/flint-v1.1:free` | 0.72 | 98% | 50% | 47% | 29.7s | 30.8s | 19.7 | 19 |
| - | `nvidia/nemotron-3.5-lightning:free` | 0.70 | 100% | - | 11% | 9.7s | 9.9s | 128.0 | 19 |
| - | `~recursive/flint-latest:free` | 0.69 | 98% | 0% | 39% | 26.6s | 30.5s | 21.4 | 18 |
| - | `~z-ai/glm-latest:free` | 0.67 | 100% | - | 6% | 14.4s | 15.1s | 64.2 | 17 |
| - | `google/gemma-4-31b-it:free` | 0.00 | - | - | 0% | - | - | - | 10 |
| - | `scaledown/toolcall-fast:free` | 0.00 | - | - | 0% | - | - | - | 9 |
| - | `scaledown/toolcall:free` | 0.00 | - | - | 0% | - | - | - | 19 |

## 看圖（收據照片）

| 排名 | 模型 | 綜合 | 準確 | 外幣 | 可用率 | 首字 | 總時間 | tok/s | 樣本 |
|---|---|---|---|---|---|---|---|---|---|
| 1 | `nvidia/nemotron-3.5-super-vl:free` | 0.73 | 80% | 50% | 50% | 4.9s | 5.4s | 137.8 | 10 |
| - | `nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free` | 0.75 | 100% | 100% | 20% | 5.5s | 5.5s | 121.9 | 10 |
| - | `google/gemma-4-26b-a4b-it:free` | 0.00 | - | - | 0% | - | - | - | 9 |
| - | `google/gemma-4-31b-it:free` | 0.00 | - | - | 0% | - | - | - | 9 |
