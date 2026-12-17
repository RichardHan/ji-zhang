# OpenRouter 免費模型排行（拾帳記帳抽取）

更新：2026-12-17 15:32（台灣時間），統計最近 72 小時，至少 3 次樣本才排名。

- 文字建議：`nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free`，備援：nvidia/nemotron-3-ultra-550b-a55b:free, nvidia/nemotron-3.5-super-vl:free
- 看圖建議：`nvidia/nemotron-3.5-super-vl:free`，備援：-

## 文字（一句話記帳、OCR 文字）

| 排名 | 模型 | 綜合 | 準確 | 外幣 | 可用率 | 首字 | 總時間 | tok/s | 樣本 |
|---|---|---|---|---|---|---|---|---|---|
| 1 | `nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free` | 0.98 | 100% | 100% | 100% | 6.9s | 6.9s | 80.7 | 8 |
| 2 | `nvidia/nemotron-3-ultra-550b-a55b:free` | 0.98 | 100% | 100% | 100% | 7.0s | 7.9s | 42.7 | 19 |
| 3 | `nvidia/nemotron-3.5-super-vl:free` | 0.89 | 88% | 100% | 89% | 5.2s | 5.6s | 102.1 | 9 |
| - | `z-ai/glm-5.3:free` | 0.76 | 100% | 100% | 21% | 2.2s | 2.8s | 69.4 | 19 |
| - | `liquid/lfm-3-1.7b:free` | 0.75 | 100% | - | 21% | 4.6s | 5.1s | 223.7 | 19 |
| - | `google/gemma-4-26b-a4b-it:free` | 0.73 | 100% | - | 11% | 2.9s | 3.7s | 61.1 | 9 |
| - | `~z-ai/glm-latest:free` | 0.71 | 100% | - | 11% | 8.4s | 9.0s | 67.1 | 19 |
| - | `recursive/flint-v1.1:free` | 0.70 | 98% | 0% | 44% | 31.0s | 32.6s | 19.0 | 18 |
| - | `~recursive/flint-latest:free` | 0.69 | 98% | 0% | 37% | 26.6s | 30.5s | 21.1 | 19 |
| - | `nvidia/nemotron-3.5-lightning:free` | 0.67 | 100% | - | 5% | 13.1s | 13.3s | 88.9 | 19 |
| - | `google/gemma-4-31b-it:free` | 0.00 | - | - | 0% | - | - | - | 10 |
| - | `scaledown/toolcall-fast:free` | 0.00 | - | - | 0% | - | - | - | 12 |
| - | `scaledown/toolcall:free` | 0.00 | - | - | 0% | - | - | - | 18 |

## 看圖（收據照片）

| 排名 | 模型 | 綜合 | 準確 | 外幣 | 可用率 | 首字 | 總時間 | tok/s | 樣本 |
|---|---|---|---|---|---|---|---|---|---|
| 1 | `nvidia/nemotron-3.5-super-vl:free` | 0.77 | 83% | 67% | 60% | 7.0s | 7.3s | 132.8 | 10 |
| - | `nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free` | 0.78 | 100% | 100% | 27% | 4.0s | 4.0s | 121.8 | 11 |
| - | `google/gemma-4-26b-a4b-it:free` | 0.00 | - | - | 0% | - | - | - | 10 |
| - | `google/gemma-4-31b-it:free` | 0.00 | - | - | 0% | - | - | - | 9 |
