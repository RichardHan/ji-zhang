# OpenRouter 免費模型排行（拾帳記帳抽取）

更新：2026-12-19 02:26（台灣時間），統計最近 72 小時，至少 3 次樣本才排名。

- 文字建議：`nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free`，備援：nvidia/nemotron-3-ultra-550b-a55b:free, nvidia/nemotron-3.5-super-vl:free
- 看圖建議：`nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free`，備援：nvidia/nemotron-3.5-super-vl:free

## 文字（一句話記帳、OCR 文字）

| 排名 | 模型 | 綜合 | 準確 | 外幣 | 可用率 | 首字 | 總時間 | tok/s | 樣本 |
|---|---|---|---|---|---|---|---|---|---|
| 1 | `nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free` | 0.97 | 100% | 100% | 94% | 6.1s | 6.1s | 83.4 | 16 |
| 2 | `nvidia/nemotron-3-ultra-550b-a55b:free` | 0.96 | 100% | 100% | 94% | 7.0s | 7.5s | 49.5 | 33 |
| 3 | `nvidia/nemotron-3.5-super-vl:free` | 0.84 | 85% | 100% | 81% | 6.5s | 7.1s | 96.9 | 16 |
| - | `z-ai/glm-5.3:free` | 0.83 | 100% | 100% | 45% | 3.2s | 3.6s | 68.5 | 33 |
| - | `~z-ai/glm-latest:free` | 0.81 | 100% | 100% | 39% | 4.9s | 5.2s | 70.3 | 33 |
| - | `recursive/flint-v1.1:free` | 0.72 | 97% | 0% | 45% | 27.3s | 28.7s | 24.2 | 33 |
| - | `liquid/lfm-3-1.7b:free` | 0.70 | 88% | - | 24% | 4.7s | 4.9s | 248.3 | 33 |
| - | `nvidia/nemotron-3.5-lightning:free` | 0.70 | 100% | 100% | 9% | 10.6s | 10.9s | 98.5 | 33 |
| - | `~recursive/flint-latest:free` | 0.67 | 91% | 0% | 41% | 26.6s | 28.7s | 23.3 | 32 |
| - | `google/gemma-4-26b-a4b-it:free` | 0.00 | - | - | 0% | - | - | - | 15 |
| - | `google/gemma-4-31b-it:free` | 0.00 | - | - | 0% | - | - | - | 16 |
| - | `scaledown/toolcall-fast:free` | 0.00 | - | - | 0% | - | - | - | 33 |
| - | `scaledown/toolcall:free` | 0.00 | - | - | 0% | - | - | - | 33 |

## 看圖（收據照片）

| 排名 | 模型 | 綜合 | 準確 | 外幣 | 可用率 | 首字 | 總時間 | tok/s | 樣本 |
|---|---|---|---|---|---|---|---|---|---|
| 1 | `nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free` | 0.85 | 100% | 100% | 53% | 5.2s | 5.3s | 111.4 | 17 |
| 2 | `nvidia/nemotron-3.5-super-vl:free` | 0.68 | 70% | 57% | 59% | 9.6s | 10.2s | 121.6 | 17 |
| - | `google/gemma-4-26b-a4b-it:free` | 0.00 | - | - | 0% | - | - | - | 18 |
| - | `google/gemma-4-31b-it:free` | 0.00 | - | - | 0% | - | - | - | 17 |
