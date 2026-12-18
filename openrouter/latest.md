# OpenRouter 免費模型排行（拾帳記帳抽取）

更新：2026-12-19 06:21（台灣時間），統計最近 72 小時，至少 3 次樣本才排名。

- 文字建議：`nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free`，備援：nvidia/nemotron-3-ultra-550b-a55b:free, nvidia/nemotron-3.5-super-vl:free
- 看圖建議：`nvidia/nemotron-3.5-super-vl:free`，備援：-

## 文字（一句話記帳、OCR 文字）

| 排名 | 模型 | 綜合 | 準確 | 外幣 | 可用率 | 首字 | 總時間 | tok/s | 樣本 |
|---|---|---|---|---|---|---|---|---|---|
| 1 | `nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free` | 0.97 | 100% | 100% | 94% | 6.1s | 6.1s | 89.8 | 18 |
| 2 | `nvidia/nemotron-3-ultra-550b-a55b:free` | 0.97 | 100% | 100% | 95% | 6.6s | 7.5s | 51.1 | 37 |
| 3 | `nvidia/nemotron-3.5-super-vl:free` | 0.86 | 87% | 100% | 83% | 6.4s | 7.1s | 99.8 | 18 |
| - | `z-ai/glm-5.3:free` | 0.82 | 100% | 100% | 41% | 3.2s | 3.6s | 68.5 | 37 |
| - | `~z-ai/glm-latest:free` | 0.80 | 100% | 100% | 35% | 4.9s | 5.2s | 70.3 | 37 |
| - | `recursive/flint-v1.1:free` | 0.71 | 97% | 0% | 43% | 27.4s | 28.7s | 24.2 | 37 |
| - | `~recursive/flint-latest:free` | 0.70 | 92% | 0% | 42% | 19.1s | 22.4s | 23.8 | 36 |
| - | `liquid/lfm-3-1.7b:free` | 0.69 | 88% | - | 22% | 4.7s | 4.9s | 248.3 | 37 |
| - | `nvidia/nemotron-3.5-lightning:free` | 0.57 | 75% | 100% | 11% | 9.7s | 10.0s | 114.4 | 37 |
| - | `google/gemma-4-26b-a4b-it:free` | 0.00 | - | - | 0% | - | - | - | 17 |
| - | `google/gemma-4-31b-it:free` | 0.00 | - | - | 0% | - | - | - | 18 |
| - | `scaledown/toolcall-fast:free` | 0.00 | - | - | 0% | - | - | - | 37 |
| - | `scaledown/toolcall:free` | 0.00 | - | - | 0% | - | - | - | 37 |

## 看圖（收據照片）

| 排名 | 模型 | 綜合 | 準確 | 外幣 | 可用率 | 首字 | 總時間 | tok/s | 樣本 |
|---|---|---|---|---|---|---|---|---|---|
| 1 | `nvidia/nemotron-3.5-super-vl:free` | 0.66 | 70% | 57% | 53% | 9.6s | 10.2s | 121.6 | 19 |
| - | `nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free` | 0.83 | 100% | 100% | 47% | 5.2s | 5.3s | 111.4 | 19 |
| - | `google/gemma-4-26b-a4b-it:free` | 0.00 | - | - | 0% | - | - | - | 20 |
| - | `google/gemma-4-31b-it:free` | 0.00 | - | - | 0% | - | - | - | 19 |
