# OpenRouter 免費模型排行（拾帳記帳抽取）

更新：2026-12-18 21:15（台灣時間），統計最近 72 小時，至少 3 次樣本才排名。

- 文字建議：`nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free`，備援：nvidia/nemotron-3-ultra-550b-a55b:free, nvidia/nemotron-3.5-super-vl:free
- 看圖建議：`nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free`，備援：nvidia/nemotron-3.5-super-vl:free

## 文字（一句話記帳、OCR 文字）

| 排名 | 模型 | 綜合 | 準確 | 外幣 | 可用率 | 首字 | 總時間 | tok/s | 樣本 |
|---|---|---|---|---|---|---|---|---|---|
| 1 | `nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free` | 0.97 | 100% | 100% | 93% | 6.5s | 6.5s | 82.6 | 15 |
| 2 | `nvidia/nemotron-3-ultra-550b-a55b:free` | 0.96 | 100% | 100% | 94% | 6.3s | 7.3s | 50.3 | 32 |
| 3 | `nvidia/nemotron-3.5-super-vl:free` | 0.83 | 83% | 100% | 80% | 6.8s | 7.5s | 97.0 | 15 |
| - | `z-ai/glm-5.3:free` | 0.83 | 100% | 100% | 45% | 3.2s | 3.6s | 68.5 | 33 |
| - | `~z-ai/glm-latest:free` | 0.80 | 100% | 100% | 36% | 4.8s | 5.3s | 70.1 | 33 |
| - | `recursive/flint-v1.1:free` | 0.72 | 96% | 0% | 50% | 28.2s | 29.8s | 21.4 | 32 |
| - | `google/gemma-4-26b-a4b-it:free` | 0.72 | 100% | - | 7% | 2.9s | 3.7s | 61.1 | 15 |
| - | `nvidia/nemotron-3.5-lightning:free` | 0.70 | 100% | 100% | 9% | 10.6s | 10.9s | 98.5 | 32 |
| - | `~recursive/flint-latest:free` | 0.69 | 92% | 0% | 44% | 22.9s | 25.5s | 22.6 | 32 |
| - | `liquid/lfm-3-1.7b:free` | 0.68 | 86% | - | 22% | 4.9s | 5.1s | 227.5 | 32 |
| - | `google/gemma-4-31b-it:free` | 0.00 | - | - | 0% | - | - | - | 16 |
| - | `scaledown/toolcall-fast:free` | 0.00 | - | - | 0% | - | - | - | 29 |
| - | `scaledown/toolcall:free` | 0.00 | - | - | 0% | - | - | - | 32 |

## 看圖（收據照片）

| 排名 | 模型 | 綜合 | 準確 | 外幣 | 可用率 | 首字 | 總時間 | tok/s | 樣本 |
|---|---|---|---|---|---|---|---|---|---|
| 1 | `nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free` | 0.85 | 100% | 100% | 53% | 5.2s | 5.3s | 111.4 | 17 |
| 2 | `nvidia/nemotron-3.5-super-vl:free` | 0.68 | 70% | 57% | 59% | 9.6s | 10.2s | 121.6 | 17 |
| - | `google/gemma-4-26b-a4b-it:free` | 0.00 | - | - | 0% | - | - | - | 18 |
| - | `google/gemma-4-31b-it:free` | 0.00 | - | - | 0% | - | - | - | 17 |
