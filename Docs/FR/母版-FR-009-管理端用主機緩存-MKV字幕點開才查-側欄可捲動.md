# 母版-FR-009　管理端打開不再等 PikPak 掃描；MKV 內建字幕改成點開才查；掃描結果壓縮後存；左側選單展開後可以捲動

- 日期：2026-11-23
- 位置：`<本 repo 根目錄>`（Git，分支 `main`）。**還沒提交**（要使用者說了才提交）。工作區原本就有的 `Docs/plan/業主交付版-訂閱會員系統規格.md` 不是這次的，沒有動它。
- 從原本的影視站（APP 版，`<原影視站資料夾>`）的 FR-057 移植過來，做法、原因、量測都寫在那一份：`<原影視站資料夾>/Docs/FR/FR-057-管理端用主機緩存-MKV字幕點開才查-側欄可捲動.md`。這裡只記母版的部分。
- 業主交付版：還沒移植（2026-11-23 那邊的工作區有另一個工作階段還沒提交的修改，要先問使用者）。

## 1. 使用者的指示（2026-11-23）

> 有個東西要優化一下：APP 版本隨着影片越來越多，重新整理的時候會直接卡在空白狀態。（後臺管理界面）
> 我們要不要建立緩存主機端的，也就是不需要一直去更新，除非我這邊要求更新？
> 理論上，要觀眾點開影片，纔會去查有沒有 ass字幕。（這次一起改）
> 如果找到多影片跟多載入會卡的原因，或者R2會卡的原因 這個要一併修到所有版本中。
> 當動畫左側的菜單展開的時候，它沒有自己的滾動條。也就是點了動畫展開之後，無法再點底下的電影或其他。

## 2. 這次改了什麼（和原站 FR-057 相同）

1. 管理端打開、重新整理時直接用主機上存好的 PikPak 清單（`/api/admin/state?keep`）；要最新的按「重新讀取 PikPak」。「從 PikPak 匯入」寫出清單讀取時間。
2. MKV 內建字幕改成點開才查（PikPak 與 R2）：掃描、R2 同步都不讀 MKV；片庫清單標 `probe`；播放頁打開時問 `/api/subs/影片代號`，後台這時才查，查到的寫回共用的掃描結果（R2 的寫回同步結果）。
3. 掃描結果（`meta` 的 `scan`）與 R2 同步結果（`r2_scan`）壓縮後才存（`backend/pack.js`）。
4. 左側選單比側欄高時可以捲動，展開分類後自動捲到看得到展開的作品。

## 3. 為什麼要改、修改前後的行為

見原站 FR-057 第 3 到 5 節。母版沒有影片，量測在原站做（管理端空白 5.5 秒 → 0.09 秒；459 支的掃描結果約 300 KB → 25 KB）。

## 4. 影響的檔案

和原站 FR-057 第 6 節相同的檔案。母版的做法：

- 和原站改之前完全相同的，直接用原站改好的版本：`backend/mkvsubs.js`、`backend/r2.js`、`site/css/glass.css`、`site/js/shell.js`、`tests/mkv-subs-api.mjs`、`tests/subs-admin-ui.mjs`、`meta-tests/risk/mkv-subs-rules.mjs`；新的檔案：`backend/pack.js`、`tests/side-scroll-ui.mjs`、`meta-tests/risk/side-scroll-rules.mjs`。
- 本來就和原站不同的，只套用這次的差異：`backend/app.js`（匯入那一行與 `rescan` 的註解不同，手動補）、`backend/store.js`、`backend/library.js`（匯入那一行手動補）、`site/js/admin.js`、`site/js/watch.js`、`site/js/catalog.js`。
- 程式註解裡的「FR-057」指原站的 FR（母版的慣例：沒寫「母版-」的 FR 編號都是原站的）。

## 5. 有沒有影響交易、下單、風控或資料判斷

沒有交易、下單或風控。資料判斷的影響和原站 FR-057 第 7 節相同（管理端的 PikPak 清單要按「重新讀取」才更新；沒人打開過的 MKV 在管理端寫「還沒查」；資料庫裡的掃描結果是壓縮過的）。

## 6. 檢查（2026-11-23，母版）

- 不用設定檔的：mkv-subs-api 94、subs-api 24、r2-api 98、frames-api 32、stats-api 93、wm-api 58、spots-api 71、r2-worker 21、template-rules 14，全過。
- 會讀 PikPak（只讀）的，照母版的做法用暫時的設定檔（`OO_INSTANCE`，服務名稱 `oo-video`；母版的 `instance.config.json` 沒動）：admin-api 57、members-api 86、anilist-api 56、subs-admin-ui 26，全過。
- 畫面（母版自己的網站開在 4191）：run 298、side-scroll-ui 8、subs-ui 24，全過。
- 檢查的檢查：mkv-subs-rules、side-scroll-rules（結果見第 7 節）。

## 7. 檢查的檢查結果

- `node meta-tests/risk/mkv-subs-rules.mjs`：28 項全過（27 條規則改壞之後都抓得到）。
- `node meta-tests/risk/side-scroll-rules.mjs`：6 項全過（5 條規則）。
