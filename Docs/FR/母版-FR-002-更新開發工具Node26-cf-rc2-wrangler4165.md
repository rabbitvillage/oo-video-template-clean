# 母版-FR-002　更新開發與上架工具：cf 1.0.0-rc.2、wrangler 4.165.0（這台電腦的 Node.js 換成 26）

- 日期：2026-11-20
- 位置：`<本 repo 根目錄>`（Git，分支 `main`）。這次的修改已提交（2026-11-21，使用者選「兩次分開提交」，這一份是第一次）。
- 相關：原本影視站的 FR-050（同樣的更新，那邊寫得比較完整）。

## 1. 使用者的指示（2026-11-19～20）

- 看過更新做法之後：「開始更新」。
- 只升 cf 時部署預演停下來（wrangler 太舊），問過之後：「一起升級」。
- 照母版的規則：兩個版本共用的改動，先改母版，再改影視站。

## 2. 這次改了什麼

| 項目 | 原本 | 現在 |
|---|---|---|
| `package.json` 的 `cf`（Cloudflare 新的命令列工具） | `1.0.0-beta.14` | `1.0.0-rc.2` |
| `package.json` 的 `wrangler`（cf 打包時交給它做） | `^4.161.0` | `^4.165.0`（裝的是 4.165.0） |
| `package-lock.json` | | 重新產生：升 cf 那次 13 個換版本、3 個拿掉（`undici` 7.29.1 → 7.30.1、`zod` 4.6.5 → 4.6.6、`workerd` 1.20261006.1 → 1.20261117.1 等）；升 wrangler 那次換掉 `wrangler`、它帶的 `workerd`（→ 1.20261118.1）、`miniflare`、`@cloudflare/kv-asset-handler`，新增 43 個（`cloudflare` 5.2.0 官方程式庫和它要用的套件） |

這台電腦（不在母版裡）：Node.js v25.2.1 → v26.13.1、全域的 cf 1.0.0-beta.14 → 1.0.0-rc.2。

更新後，母版與原本影視站的 `package.json`、`package-lock.json` 一模一樣。

## 3. 為什麼要改

原本影視站 2026-11-19 的資安檢查查到：Node.js 25 已經停止支援；cf 1.0.0-beta.14 帶著的套件有安全公告（`undici` 4 個高、4 個中，`zod` 1 個高）。新版 cf 只支援 Node.js 22、24、26，而且要 wrangler 4.163.0 以上才能打包、上架。母版是兩個版本的底，開新版本時要拿到同樣的新工具。

## 4. 修改前

`cf` 1.0.0-beta.14、`wrangler` 4.161.0；這台電腦的 Node.js 是 v25.2.1。

## 5. 修改後

`cf` 1.0.0-rc.2、`wrangler` 4.165.0；Node.js v26.13.1。程式、設定（`instance.config.json` 還是全空）、檢查都沒有改。

套件安裝時要自動執行的程式（`esbuild`、`fsevents`、`workerd` 兩個版本）被 npm 11.20 擋下，沒有放行（放行要改專案設定）。檢查確認不跑它們也能用。

## 6. 影響的檔案

- 修改：`package.json`、`package-lock.json`。
- 新增：這份 FR。
- 重新安裝（不進版本控管）：`node_modules/`。

萬一要退回：`git -C <本 repo 根目錄> checkout -- package.json package-lock.json`，再執行 `npm install`。

## 7. 有沒有影響交易、下單、風控或資料判斷

沒有交易或下單。只換了開發、檢查、打包用的工具；程式與資料判斷都沒有改。母版不上架。

## 8. 檢查（2026-11-20，在母版上跑）

| 檢查 | 結果 |
|---|---|
| `cf --version`（在母版裡） | 1.0.0-rc.2 |
| `npm audit`（改過名字的副本；兩邊的套件檔一樣） | 0 個弱點 |
| `sh tools/deploy.sh --dry-run` | 停下來，說這個版本還沒設定「服務名稱」（母版本來就該停，和 母版-FR-001 一樣） |
| `cf build` | 停在 `cloudflare.config.ts` 的檢查，說 `instance.config.json` 還沒填 name、domain、d1.name、d1.id、r2。代表新版 cf 讀得了母版的設定檔（包含 `instance.config.json` 與 `backend/features.js` 兩個匯入），而且停在該停的地方 |
| `SITE=http://localhost:4176/ node tests/run.mjs`（首頁與播放頁；母版的預覽伺服器暫時開在 4176，檢查完已關掉） | 289 項全過 |
| `node tests/r2-worker.mjs`（和正式站同一個引擎；workerd 的安裝程式沒跑） | 21 項全過 |
| `node tests/template-rules.mjs` | 14 項全過 |

沒跑的：
- 填好假設定之後的完整打包。同樣的工具在原本的影視站打包成功（FR-050）。
- 後台檢查（`r2-api`、`frames-api`、`wm-api`、`subs-api`、`chat-api`、`r2-tool`、`stream-inputs`）：在原本的影視站用同一個 Node.js 跑過，全過；母版沒有另外跑。
