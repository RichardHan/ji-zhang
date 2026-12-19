# OpenRouter 免費模型排行（拾帳記帳抽取）

更新：2026-12-19 09:29（台灣時間），統計最近 72 小時，至少 3 次樣本才排名。

- 文字建議：`nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free`，備援：nvidia/nemotron-3-ultra-550b-a55b:free, nvidia/nemotron-3.5-super-vl:free
- 看圖建議：`nvidia/nemotron-3.5-super-vl:free`，備援：-

## 文字（一句話記帳、OCR 文字）

| 排名 | 模型 | 綜合 | 準確 | 外幣 | 可用率 | 首字 | 總時間 | tok/s | 樣本 |
|---|---|---|---|---|---|---|---|---|---|
| 1 | `nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free` | 0.97 | 100% | 100% | 95% | 6.2s | 6.2s | 93.9 | 19 |
| 2 | `nvidia/nemotron-3-ultra-550b-a55b:free` | 0.97 | 100% | 100% | 95% | 6.3s | 7.2s | 52.0 | 39 |
| 3 | `nvidia/nemotron-3.5-super-vl:free` | 0.87 | 88% | 100% | 84% | 6.5s | 7.1s | 98.3 | 19 |
| - | `z-ai/glm-5.3:free` | 0.81 | 100% | 100% | 38% | 3.2s | 3.6s | 68.5 | 39 |
| - | `~z-ai/glm-latest:free` | 0.79 | 100% | 100% | 33% | 4.9s | 5.2s | 70.3 | 39 |
| - | `recursive/flint-v1.1:free` | 0.71 | 97% | 0% | 44% | 27.3s | 28.6s | 24.3 | 39 |
| - | `~recursive/flint-latest:free` | 0.70 | 92% | 0% | 45% | 23.4s | 25.2s | 23.8 | 38 |
| - | `liquid/lfm-3-1.7b:free` | 0.69 | 88% | - | 21% | 4.7s | 4.9s | 248.3 | 39 |
| - | `nvidia/nemotron-3.5-lightning:free` | 0.57 | 75% | 100% | 10% | 9.7s | 10.0s | 114.4 | 39 |
| - | `google/gemma-4-26b-a4b-it:free` | 0.00 | - | - | 0% | - | - | - | 18 |
| - | `google/gemma-4-31b-it:free` | 0.00 | - | - | 0% | - | - | - | 19 |
| - | `scaledown/toolcall-fast:free` | 0.00 | - | - | 0% | - | - | - | 39 |
| - | `scaledown/toolcall:free` | 0.00 | - | - | 0% | - | - | - | 39 |

## 看圖（收據照片）

| 排名 | 模型 | 綜合 | 準確 | 外幣 | 可用率 | 首字 | 總時間 | tok/s | 樣本 |
|---|---|---|---|---|---|---|---|---|---|
| 1 | `nvidia/nemotron-3.5-super-vl:free` | 0.66 | 70% | 57% | 50% | 9.6s | 10.2s | 121.6 | 20 |
| - | `nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free` | 0.83 | 100% | 100% | 45% | 5.2s | 5.3s | 111.4 | 20 |
| - | `google/gemma-4-26b-a4b-it:free` | 0.00 | - | - | 0% | - | - | - | 21 |
| - | `google/gemma-4-31b-it:free` | 0.00 | - | - | 0% | - | - | - | 20 |
