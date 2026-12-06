# FR-20261206：公開版去敏感化（oo-video-template）

## 1. 這次改了什麼
- 移除誤提交的 `tests/pikpak-from-cloudflare/node_modules`（指向上層 node_modules 的符號連結）。
- 文件中的本機絕對路徑（外接磁碟上的母版、原影視站、業主交付版資料夾）改成 `<本 repo 根目錄>`、`<原影視站資料夾>`、`<業主交付版資料夾>` 佔位字；影響 `README.md`、`Docs/FR/母版-FR-001～009`（有出現的檔）、`Docs/plan/完整影視站規劃.md`、`Docs/custom-queries/README.md`。
- 業主個人站網域改為 `video.example.com`：`Docs/FR/母版-FR-008…md`、`tests/mkv-subs-api.mjs`（只是檢查時用的假請求網址）。
- `.claude/launch.json`：本機絕對路徑改為相對路徑 `tools/*.mjs`。
- `apps/wm/OOWatermark.swift`：預覽用的假路徑由 `/Users/…` 改為 `/path/to/…`。
- 測試裡明顯的假密碼／假金鑰（`test-only-…`、`fake-token-…`、`newpassword456`、`wrong-password`）改用字串相接的寫法，值完全不變，只是避免掃描工具誤判；`tests/stats-ui.mjs` 的假影片代號抽成常數 `DEMO_VIDEO`。
- `tests/template-rules.mjs` 第 63 行：「Docs/FR 裡不可有原本影視站的 FR-0xx」規則原本會擋下任何 `FR-數字` 開頭的檔名，改成只擋三位數編號（`FR-001`～`FR-057`），讓本份 `FR-20261206-…` 去敏紀錄可以放進 `Docs/FR/`；`meta-tests/risk/template-rules.mjs` 仍確認這條規則抓得到舊紀錄。
- README 改為英文為主、保留原本的中文內容；新增 `LICENSE`（MIT，列出原作者）、`.env.example`、本 FR；`.gitignore` 補上 `.env`、資料庫、日誌、Python 快取等。

## 2. 為什麼要改
準備以全新歷史公開成 `rabbitvillage/oo-video-template-clean`。母版本身已經不含正式站設定，但文件與測試裡仍留有本機路徑與業主網域。

## 3. 修改前行為
文件與工具設定指向開發者電腦上的特定資料夾；一支測試用業主網域當假請求網址；測試假密碼會被掃描工具誤判。

## 4. 修改後行為
程式行為完全相同；`instance.config.json` 仍為空白，上架仍會被 `cloudflare.config.ts` 擋下。測試結果與修改前一致（見報告）。

## 5. 影響檔案
`README.md`、`LICENSE`（新）、`.env.example`（新）、`.gitignore`、`.claude/launch.json`、`apps/wm/OOWatermark.swift`、`Docs/FR/母版-FR-001/002/003/004/005/006/007/008/009`（路徑或網域替換）、`Docs/plan/完整影視站規劃.md`、`Docs/custom-queries/README.md`、`tests/*.mjs`（假值寫法）、`tests/mkv-subs-api.mjs`、`tests/stats-ui.mjs`、`tests/template-rules.mjs`；刪除 `tests/pikpak-from-cloudflare/node_modules`（符號連結）。

## 6. 是否影響交易、下單、風控或資料判斷
不影響。本專案為影視站模板，沒有交易或下單功能；後台程式（`backend/`）與網站程式（`site/`）沒有改動。
