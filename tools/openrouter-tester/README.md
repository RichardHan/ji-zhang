# openrouter-tester：OpenRouter 免費模型實測

每小時用拾帳 App **真正送出的提示詞**，實測 OpenRouter 上所有 `:free` 模型的速度與記帳抽取準確度，
產出排行檔 `latest.json`。App 讀這份檔案決定先用哪個免費模型，不再照字母順序或寫死的清單亂選。

- 程式：本資料夾（Python 標準函式庫，不用安裝套件）
- 排程：`.github/workflows/openrouter-bench.yml`，每小時第 23 分跑一次，也可手動觸發
- 結果：`bench-results` 分支的 `openrouter/`（不 commit 到 main，所以不會觸發 APK 建置、不弄亂 main 歷史）
  - 機器讀：<https://raw.githubusercontent.com/RichardHan/ji-zhang/bench-results/openrouter/latest.json>
  - 人看：<https://github.com/RichardHan/ji-zhang/blob/bench-results/openrouter/latest.md>

## 測什麼

| 類別 | 題目 | 重點 |
|---|---|---|
| 文字（一句話記帳） | 午餐 120 信用卡、昨天晚餐 350 搭車 180、前天京都御守 800 日圓、12/10 掛號費、薪水 52000 | 相對日期、一句多筆、外幣、收入 |
| 文字（手機 OCR 後） | 全家收據（只有 `$`）、LAWSON 收據（只有 `円`） | 不能把「現金 100」「お預り 1,000」當金額；円不是台幣 |
| 看圖（收據照片） | 全家、7-11（民國年）、高鐵（NT$1,490）、LAWSON（円）、UNIQLO（¥）、Starbucks 西雅圖（只有 `$`、月/日/年）、巴黎咖啡館（10,50 €、日/月/年） | 外幣辨識、千分位、小數逗號、日期格式 |

收據都是合成的（`make_receipts.py` 產生，固定亂數種子），沒有真實個資。正確答案在 `testset/cases.json`。

每題比對 App 會用到的欄位：金額、幣別、日期、類別、收入/支出（有指定時也比付款方式）。
收據題允許拆成多筆，只要加總等於總計。分數 = 答對欄位 ÷ 總欄位。

提示詞照抄 `app/src/ai/parse.ts`；`tests/test_prompts.py` 會比對 App 原始碼，App 改提示詞而這裡沒跟上時，PR 的單元測試會失敗。

## 指標與排名

每個模型分「文字」「看圖」兩份成績，統計最近 72 小時：

- `availability` 可用率：有回應且非空的比例（上游限流、逾時、找不到供應商都算失敗）
- `accuracy` 準確度：成功回應的平均分數；另外列 `amount_accuracy`、`currency_accuracy`、`foreign_currency_accuracy`（外幣題幣別答對率）
- `ttft_ms_p50` 首字延遲、`total_ms_p50` 總時間、`tokens_per_sec_p50` 每秒 token（中位數）
- `score` 綜合 = 0.55 × 準確度 + 0.30 × 可用率 + 0.15 × 速度（3 秒內滿分、40 秒以上 0 分）

要被推薦需同時符合：樣本 ≥ 3、可用率 ≥ 50%、準確度 ≥ 60%、外幣幣別答對率 ≥ 50%（有外幣樣本時）。
剛開始樣本不夠時 `status` 是 `warming_up`、`recommended` 為 `null`，App 應繼續用內建清單。

## 免費額度怎麼算（重要）

OpenRouter 免費模型限制：**每分鐘 20 次**；每天 **50 次**（帳號累計儲值未滿 10 美元）或 **1,000 次**（滿 10 美元）。
每天在 UTC 0 點（台灣早上 8 點）重置。額度是**整個帳號共用**，多開金鑰也不會變多，所以測試會吃掉手機 App 能用的次數。

因此每輪開跑前先查 `GET /api/v1/key` 的 `free_model_daily_requests.remaining`，然後：

1. 先保留 30% 給手機 App（`BENCH_RESERVE_RATIO`）
2. 剩下的平均分給今天剩下的每一小時
3. 每輪最多 60 次（`BENCH_MAX_REQUESTS`）、最多跑 20 分鐘，請求間隔 3.5 秒（每分鐘約 17 次）
4. 模型輪流測：最久沒測的先測，題目輪替；碰到「今日額度用完」立刻停

| 帳號等級 | 每天可給測試 | 每小時約 | 免費模型約 30 個時，每個模型多久測一次 |
|---|---|---|---|
| 每天 50 次 | 35 次 | 1 次 | 約一天一次，排行要好幾天才穩 |
| 每天 1,000 次 | 700 次 | 29 次 | 約每小時一次，一天內就有排行 |

想讓排行更快更準，最有效的是帳號儲值滿 10 美元（只用免費模型不會扣款）。

## 設定步驟（一次性）

1. **合併這個 PR**（程式與測試集進 main）。
2. **加 workflow 檔**：Claude 的 GitHub App 沒有改 workflow 的權限，所以要你自己加。
   在 GitHub 網頁 → Add file → Create new file，路徑填 `.github/workflows/openrouter-bench.yml`，
   內容貼上 `tools/openrouter-tester/workflow/openrouter-bench.yml`，commit 到 main（或加進這個 PR 的分支再合併）。
3. **加金鑰**：Settings → Secrets and variables → Actions → New repository secret，
   名稱 `OPENROUTER_API_KEY`，值是你的 OpenRouter 金鑰。金鑰只存在 GitHub secret，不會出現在 log 或結果裡。
4. **手動跑第一輪**：Actions → OpenRouter free model bench → Run workflow。跑完在該次執行的 Summary 看得到排行表。
5. 之後每小時自動跑。沒設金鑰時每輪只會出現一則警告並跳過，不會失敗。

## App 怎麼讀結果

repo 是公開的，所以 App 直接抓 raw 網址，不需要權杖（私人 repo 就必須帶權杖，不適合放進 App，這也是結果放公開分支的原因）。
raw.githubusercontent.com 有約 5 分鐘快取，對每小時更新的資料沒影響。

`latest.json` 主要欄位（`schema_version` 變了代表格式不相容）：

```json
{
  "schema_version": 1,
  "generated_at": "2026-12-13T08:23:41Z",
  "generated_at_taipei": "2026-12-13 16:23",
  "status": "ok",
  "recommended": { "text": "某模型:free", "vision": "某看圖模型:free" },
  "fallbacks": { "text": ["…", "…"], "vision": ["…"] },
  "models": [
    { "id": "…:free", "vision": true,
      "text":  { "rank": 1, "score": 0.91, "accuracy": 0.95, "availability": 0.9,
                 "foreign_currency_accuracy": 1.0, "ttft_ms_p50": 820, "total_ms_p50": 3100,
                 "tokens_per_sec_p50": 48.2, "samples": 12, "eligible": true },
      "image": { "...": "同上" },
      "last_tested_at": "…", "last_error": null }
  ]
}
```

建議用法（App 端，TypeScript）：

```ts
const BENCH_URL =
  'https://raw.githubusercontent.com/RichardHan/ji-zhang/bench-results/openrouter/latest.json'

/** 依實測結果排出的候選順序；拿不到、格式不符或超過 3 天沒更新就回空陣列，App 用原本的清單。 */
export async function benchOrder(kind: 'text' | 'vision', freeIdsInCatalog: string[]): Promise<string[]> {
  try {
    const res = await fetch(BENCH_URL, { cache: 'no-store' })
    if (!res.ok) return []
    const b = await res.json()
    if (b?.schema_version !== 1) return []
    if (Date.now() - Date.parse(b.generated_at) > 3 * 24 * 3600 * 1000) return []
    const ids: string[] = [b.recommended?.[kind], ...(b.fallbacks?.[kind] ?? [])].filter(Boolean)
    return ids.filter((id) => freeIdsInCatalog.includes(id)) // 只用目前目錄裡還在的免費模型
  } catch {
    return []
  }
}
```

把 `benchOrder()` 的結果放在 `rankFreeCandidates()` 最前面、內建 `PREFERRED_FREE_*` 清單之後接著排，並快取 1 小時即可。
第一個失敗就照順序換下一個（App 現有的自動換模型邏輯）。

## 本機執行

```bash
cd tools/openrouter-tester
python3 -m unittest discover -s tests -t .           # 單元測試，不連網
python3 -m orbench.run --out /tmp/bench --mock --no-sleep   # 用假模型跑完整流程
OPENROUTER_API_KEY=... python3 -m orbench.run --out /tmp/bench --max-requests 5   # 真的打 5 次
python3 make_receipts.py                              # 改了收據內容才需要重產圖片（要 Pillow）
```

## 檔案

```
tools/openrouter-tester/
  orbench/run.py        每輪主程式
  orbench/client.py     OpenRouter 串流呼叫與計時
  orbench/scoring.py    評分（JSON 解析與 App 相同）
  orbench/plan.py       免費模型篩選、額度分配、輪替
  orbench/aggregate.py  排行與 latest.json / latest.md
  orbench/prompts.py    App 的提示詞（有測試確保同步）
  testset/cases.json    題目與正確答案
  testset/images/       合成收據圖
  workflow/openrouter-bench.yml   要貼到 .github/workflows/ 的檔案
bench-results 分支：
  openrouter/latest.json、latest.md、state.json（輪替進度）、history/YYYY-MM-DD.jsonl（保留 30 天）
```
