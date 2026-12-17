# OpenRouter 免費模型排行（拾帳記帳抽取）

更新：2026-12-18 03:59（台灣時間），統計最近 72 小時，至少 3 次樣本才排名。

- 文字建議：`nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free`，備援：nvidia/nemotron-3-ultra-550b-a55b:free, nvidia/nemotron-3.5-super-vl:free
- 看圖建議：`nvidia/nemotron-3.5-super-vl:free`，備援：-

## 文字（一句話記帳、OCR 文字）

| 排名 | 模型 | 綜合 | 準確 | 外幣 | 可用率 | 首字 | 總時間 | tok/s | 樣本 |
|---|---|---|---|---|---|---|---|---|---|
| 1 | `nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free` | 0.96 | 100% | 100% | 92% | 6.6s | 6.7s | 81.9 | 12 |
| 2 | `nvidia/nemotron-3-ultra-550b-a55b:free` | 0.96 | 100% | 100% | 92% | 6.2s | 7.5s | 46.8 | 26 |
| 3 | `nvidia/nemotron-3.5-super-vl:free` | 0.86 | 82% | 100% | 92% | 5.8s | 6.2s | 97.2 | 12 |
| - | `z-ai/glm-5.3:free` | 0.81 | 100% | 100% | 38% | 5.0s | 5.5s | 65.4 | 26 |
| - | `~z-ai/glm-latest:free` | 0.78 | 100% | 100% | 35% | 9.4s | 9.8s | 65.1 | 26 |
| - | `liquid/lfm-3-1.7b:free` | 0.74 | 100% | - | 19% | 5.5s | 6.2s | 175.6 | 26 |
| - | `google/gemma-4-26b-a4b-it:free` | 0.72 | 100% | - | 8% | 2.9s | 3.7s | 61.1 | 12 |
| - | `recursive/flint-v1.1:free` | 0.72 | 97% | 0% | 50% | 29.2s | 30.9s | 22.7 | 26 |
| - | `~recursive/flint-latest:free` | 0.72 | 99% | 0% | 42% | 26.6s | 28.7s | 21.4 | 26 |
| - | `nvidia/nemotron-3.5-lightning:free` | 0.69 | 100% | 100% | 8% | 11.8s | 12.1s | 93.7 | 26 |
| - | `google/gemma-4-31b-it:free` | 0.00 | - | - | 0% | - | - | - | 13 |
| - | `scaledown/toolcall-fast:free` | 0.00 | - | - | 0% | - | - | - | 19 |
| - | `scaledown/toolcall:free` | 0.00 | - | - | 0% | - | - | - | 25 |

## 看圖（收據照片）

| 排名 | 模型 | 綜合 | 準確 | 外幣 | 可用率 | 首字 | 總時間 | tok/s | 樣本 |
|---|---|---|---|---|---|---|---|---|---|
| 1 | `nvidia/nemotron-3.5-super-vl:free` | 0.67 | 71% | 50% | 50% | 9.0s | 9.3s | 127.9 | 14 |
| - | `nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free` | 0.80 | 100% | 100% | 36% | 5.2s | 5.3s | 104.8 | 14 |
| - | `google/gemma-4-26b-a4b-it:free` | 0.00 | - | - | 0% | - | - | - | 14 |
| - | `google/gemma-4-31b-it:free` | 0.00 | - | - | 0% | - | - | - | 13 |
