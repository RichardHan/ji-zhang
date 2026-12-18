# OpenRouter 免費模型排行（拾帳記帳抽取）

更新：2026-12-18 13:43（台灣時間），統計最近 72 小時，至少 3 次樣本才排名。

- 文字建議：`nvidia/nemotron-3-ultra-550b-a55b:free`，備援：nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free, nvidia/nemotron-3.5-super-vl:free
- 看圖建議：`nvidia/nemotron-3.5-super-vl:free`，備援：-

## 文字（一句話記帳、OCR 文字）

| 排名 | 模型 | 綜合 | 準確 | 外幣 | 可用率 | 首字 | 總時間 | tok/s | 樣本 |
|---|---|---|---|---|---|---|---|---|---|
| 1 | `nvidia/nemotron-3-ultra-550b-a55b:free` | 0.96 | 100% | 100% | 93% | 5.7s | 6.4s | 52.8 | 28 |
| 2 | `nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free` | 0.96 | 100% | 100% | 92% | 6.5s | 6.5s | 82.6 | 13 |
| 3 | `nvidia/nemotron-3.5-super-vl:free` | 0.87 | 83% | 100% | 92% | 6.8s | 7.5s | 97.0 | 13 |
| - | `z-ai/glm-5.3:free` | 0.80 | 100% | 100% | 38% | 6.8s | 7.4s | 64.8 | 29 |
| - | `~z-ai/glm-latest:free` | 0.77 | 100% | 100% | 31% | 9.4s | 9.8s | 65.1 | 29 |
| - | `recursive/flint-v1.1:free` | 0.72 | 97% | 0% | 50% | 28.2s | 29.8s | 21.3 | 28 |
| - | `google/gemma-4-26b-a4b-it:free` | 0.72 | 100% | - | 8% | 2.9s | 3.7s | 61.1 | 13 |
| - | `nvidia/nemotron-3.5-lightning:free` | 0.70 | 100% | 100% | 11% | 10.6s | 10.9s | 98.5 | 28 |
| - | `~recursive/flint-latest:free` | 0.69 | 91% | 0% | 46% | 26.6s | 28.7s | 21.9 | 28 |
| - | `liquid/lfm-3-1.7b:free` | 0.66 | 83% | - | 21% | 5.0s | 5.4s | 222.3 | 28 |
| - | `google/gemma-4-31b-it:free` | 0.00 | - | - | 0% | - | - | - | 14 |
| - | `scaledown/toolcall-fast:free` | 0.00 | - | - | 0% | - | - | - | 25 |
| - | `scaledown/toolcall:free` | 0.00 | - | - | 0% | - | - | - | 28 |

## 看圖（收據照片）

| 排名 | 模型 | 綜合 | 準確 | 外幣 | 可用率 | 首字 | 總時間 | tok/s | 樣本 |
|---|---|---|---|---|---|---|---|---|---|
| 1 | `nvidia/nemotron-3.5-super-vl:free` | 0.69 | 75% | 60% | 53% | 9.5s | 10.0s | 122.9 | 15 |
| - | `nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free` | 0.83 | 100% | 100% | 47% | 5.2s | 5.3s | 120.1 | 15 |
| - | `google/gemma-4-26b-a4b-it:free` | 0.00 | - | - | 0% | - | - | - | 16 |
| - | `google/gemma-4-31b-it:free` | 0.00 | - | - | 0% | - | - | - | 15 |
