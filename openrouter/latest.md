# OpenRouter 免費模型排行（拾帳記帳抽取）

更新：2026-12-18 07:50（台灣時間），統計最近 72 小時，至少 3 次樣本才排名。

- 文字建議：`nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free`，備援：nvidia/nemotron-3-ultra-550b-a55b:free, nvidia/nemotron-3.5-super-vl:free
- 看圖建議：`nvidia/nemotron-3.5-super-vl:free`，備援：-

## 文字（一句話記帳、OCR 文字）

| 排名 | 模型 | 綜合 | 準確 | 外幣 | 可用率 | 首字 | 總時間 | tok/s | 樣本 |
|---|---|---|---|---|---|---|---|---|---|
| 1 | `nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free` | 0.96 | 100% | 100% | 92% | 6.6s | 6.6s | 82.0 | 12 |
| 2 | `nvidia/nemotron-3-ultra-550b-a55b:free` | 0.96 | 100% | 100% | 92% | 6.2s | 7.3s | 51.5 | 26 |
| 3 | `nvidia/nemotron-3.5-super-vl:free` | 0.85 | 82% | 100% | 92% | 7.3s | 8.2s | 96.9 | 12 |
| - | `z-ai/glm-5.3:free` | 0.81 | 100% | 100% | 38% | 5.0s | 5.5s | 65.4 | 26 |
| - | `~z-ai/glm-latest:free` | 0.78 | 100% | 100% | 35% | 9.4s | 9.8s | 65.1 | 26 |
| - | `google/gemma-4-26b-a4b-it:free` | 0.72 | 100% | - | 8% | 2.9s | 3.7s | 61.1 | 12 |
| - | `~recursive/flint-latest:free` | 0.72 | 99% | 0% | 42% | 26.6s | 28.7s | 21.4 | 26 |
| - | `recursive/flint-v1.1:free` | 0.70 | 96% | 0% | 46% | 31.0s | 32.6s | 21.2 | 26 |
| - | `nvidia/nemotron-3.5-lightning:free` | 0.69 | 100% | 100% | 8% | 11.8s | 12.1s | 93.7 | 26 |
| - | `liquid/lfm-3-1.7b:free` | 0.67 | 83% | - | 23% | 5.0s | 5.4s | 222.3 | 26 |
| - | `google/gemma-4-31b-it:free` | 0.00 | - | - | 0% | - | - | - | 13 |
| - | `scaledown/toolcall-fast:free` | 0.00 | - | - | 0% | - | - | - | 23 |
| - | `scaledown/toolcall:free` | 0.00 | - | - | 0% | - | - | - | 25 |

## 看圖（收據照片）

| 排名 | 模型 | 綜合 | 準確 | 外幣 | 可用率 | 首字 | 總時間 | tok/s | 樣本 |
|---|---|---|---|---|---|---|---|---|---|
| 1 | `nvidia/nemotron-3.5-super-vl:free` | 0.67 | 71% | 50% | 50% | 9.0s | 9.3s | 123.0 | 14 |
| - | `nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free` | 0.82 | 100% | 100% | 43% | 6.2s | 6.3s | 112.4 | 14 |
| - | `google/gemma-4-26b-a4b-it:free` | 0.00 | - | - | 0% | - | - | - | 14 |
| - | `google/gemma-4-31b-it:free` | 0.00 | - | - | 0% | - | - | - | 13 |
