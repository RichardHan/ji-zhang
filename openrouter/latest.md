# OpenRouter 免費模型排行（拾帳記帳抽取）

更新：2026-12-17 23:34（台灣時間），統計最近 72 小時，至少 3 次樣本才排名。

- 文字建議：`nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free`，備援：nvidia/nemotron-3-ultra-550b-a55b:free, nvidia/nemotron-3.5-super-vl:free
- 看圖建議：`nvidia/nemotron-3.5-super-vl:free`，備援：-

## 文字（一句話記帳、OCR 文字）

| 排名 | 模型 | 綜合 | 準確 | 外幣 | 可用率 | 首字 | 總時間 | tok/s | 樣本 |
|---|---|---|---|---|---|---|---|---|---|
| 1 | `nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free` | 0.95 | 100% | 100% | 90% | 7.2s | 7.2s | 81.9 | 10 |
| 2 | `nvidia/nemotron-3-ultra-550b-a55b:free` | 0.95 | 100% | 100% | 91% | 7.3s | 8.3s | 42.9 | 22 |
| 3 | `nvidia/nemotron-3.5-super-vl:free` | 0.83 | 78% | 100% | 90% | 5.8s | 6.2s | 100.6 | 10 |
| - | `z-ai/glm-5.3:free` | 0.80 | 100% | 100% | 32% | 2.4s | 3.1s | 66.0 | 22 |
| - | `~z-ai/glm-latest:free` | 0.77 | 100% | 100% | 23% | 3.3s | 3.8s | 63.1 | 22 |
| - | `liquid/lfm-3-1.7b:free` | 0.75 | 100% | - | 18% | 4.6s | 5.1s | 223.7 | 22 |
| - | `google/gemma-4-26b-a4b-it:free` | 0.73 | 100% | - | 10% | 2.9s | 3.7s | 61.1 | 10 |
| - | `recursive/flint-v1.1:free` | 0.69 | 97% | 0% | 45% | 33.2s | 35.0s | 19.0 | 22 |
| - | `nvidia/nemotron-3.5-lightning:free` | 0.69 | 100% | 100% | 9% | 11.8s | 12.1s | 93.7 | 22 |
| - | `~recursive/flint-latest:free` | 0.69 | 98% | 0% | 36% | 27.2s | 30.6s | 21.2 | 22 |
| - | `google/gemma-4-31b-it:free` | 0.00 | - | - | 0% | - | - | - | 11 |
| - | `scaledown/toolcall-fast:free` | 0.00 | - | - | 0% | - | - | - | 15 |
| - | `scaledown/toolcall:free` | 0.00 | - | - | 0% | - | - | - | 21 |

## 看圖（收據照片）

| 排名 | 模型 | 綜合 | 準確 | 外幣 | 可用率 | 首字 | 總時間 | tok/s | 樣本 |
|---|---|---|---|---|---|---|---|---|---|
| 1 | `nvidia/nemotron-3.5-super-vl:free` | 0.69 | 71% | 50% | 58% | 9.0s | 9.3s | 127.9 | 12 |
| - | `nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free` | 0.79 | 100% | 100% | 33% | 4.6s | 4.6s | 109.9 | 12 |
| - | `google/gemma-4-26b-a4b-it:free` | 0.00 | - | - | 0% | - | - | - | 12 |
| - | `google/gemma-4-31b-it:free` | 0.00 | - | - | 0% | - | - | - | 11 |
