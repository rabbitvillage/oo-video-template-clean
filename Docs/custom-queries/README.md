# 常用指令

> 這份是從原本的影視站帶過來的。母版沒有正式站：下面寫「正式網址」「正式網站」的地方，指的是你正在開發的那個版本，
> 網址等設定在 `instance.config.json`（說明見 `Docs/版本設定.md`）。指令裡的 `正式網址` 要換成那個版本的網域，
> `服務名稱` 是 `instance.config.json` 的 `name`。
> 文中與程式註解裡的「FR-001 到 FR-049」是原本影視站的功能修訂紀錄，放在 `<原影視站資料夾>/Docs/FR/`；母版自己的紀錄是 `Docs/FR/母版-FR-*.md`。

## 確認母版沒有混進正式站的東西（改完母版之後跑一次，母版-FR-001）
```bash
node tests/template-rules.mjs
```
- 用途：確認母版只有架構：`instance.config.json` 全部留空、程式裡沒有寫死的網址／帳戶／直播網域／鑰匙圈名稱、AniList 程式碼還在但關著、沒有影片字幕 .nfo 資料庫檔、圖片只有示範的 3 張、沒有原本影視站的 FR 與截圖。
- 參數：不用。後面加一個資料夾路徑，就改檢查那個資料夾。
- 解讀：最後一行「母版規則：全部通過」就是乾淨的；沒過的那一項後面會寫是哪個檔案。
- 注意：這是母版專用。開出來的版本填了自己的設定，在那邊本來就不會過，不要拿它當版本的檢查。只讀檔案，不連網路。

## 確認「母版規則」這個檢查本身有用（改了 tests/template-rules.mjs 之後跑）
```bash
node meta-tests/risk/template-rules.mjs
```
- 用途：在暫時的複本上故意弄壞一處（填網址、打開 AniList、放一支影片…共 10 種），確認規則檢查每一種都抓得到。
- 解讀：「母版規則的檢查：全部通過」才算數。出現「找不到要弄壞的地方」是程式的寫法改了，要更新那份清單。
- 注意：專案裡的檔案完全不動，不連網路。

## 看這個版本的設定（要上架、要連正式網站之前）
```bash
cat instance.config.json
```
- 用途：看服務名稱、網址、資料庫、儲存桶填了什麼。每一項的意思在 `Docs/版本設定.md`。
- 解讀：全部是空的就是母版，**不能拿來上架**（`sh tools/deploy.sh` 與 `cf deploy` 會直接停下）。
- 注意：不能拿這個檔案的內容判斷正式站「現在」的狀態；它只是這份程式要連到哪裡。

## 在自己電腦上預覽網站
```bash
node tools/serve.mjs
```
- 用途：啟動本機預覽，然後用瀏覽器開 `http://localhost:4173`。
- 參數：可在後面加連接埠，例如 `node tools/serve.mjs 8080`。
- 解讀：終端機出現「預覽網址」就代表啟動成功；按 Ctrl+C 停止。
- 注意：這只是本機預覽用，不能拿來當正式上線的伺服器。

## 檢查首頁功能有沒有壞（改完東西之後跑一次）
```bash
node tests/run.mjs
```
- 用途：自動把使用者會做的操作做一遍（打字找標籤、選標籤、鍵盤操作、排序、註冊／登入／登出、側欄收合、切換系列、動畫進行中連續快速點擊、首頁的直播輪播、直播頁、直播頁的資訊區與彈幕），確認結果正確。2026-11-17 共 255 項。
- 參數：不用參數。要先在另一個終端機執行 `node tools/serve.mjs`。
- 解讀：最後一行是「全部通過」就代表功能沒壞。有 `✗` 的那一行就是壞掉的地方，下面的「實際結果」是當下看到的值。
- 注意：它只檢查「功能對不對」，不檢查「好不好看」。動畫中途有沒有重影、脫節，要用下面的「錄下動畫的每一格」用眼睛看。

## 重新產生全部預覽圖（畫面有改動之後跑一次）
```bash
node tools/previews.mjs
```
- 用途：把 `Docs/preview/` 裡的圖全部重拍。「首頁-…」是靜止畫面；「過渡-…」是動畫播到一半的那一格。
- 參數：不用參數。要先執行 `node tools/serve.mjs`。
- 解讀：每更新一張會印一行「已更新」。
- 注意：會直接覆蓋 `Docs/preview/` 裡同名的舊圖。

## 錄下動畫的每一格（檢查動畫中途有沒有瑕疵）
```bash
node tools/cast.mjs /tmp/side tests/motion/side-toggle.js tests/motion/at-videos.js
```
- 用途：把一段動畫實際播出來的每一格存成圖片，一張一張看有沒有重影、東西脫節、被別的東西蓋住。
- 參數：依序是「輸出檔名前綴」「觸發動作的檔案」「事前準備的檔案（沒有就填 `-`）」，後面可再加「寬」「高」「錄多久（毫秒）」。現成的動作放在 `tests/motion/`：
  - 側欄收合：`side-toggle.js`（準備：`at-videos.js`）
  - 註冊視窗從影片展開：`open-sheet.js`（準備：`at-videos.js`）
  - 標籤飛進搜尋框：`pick-tag.js`（準備：`panel-open.js`）
- 解讀：會存成 `前綴-00.png`、`前綴-01.png`…，並印出每一格距離第一格幾毫秒。第一格是動作之前的畫面，之後才是動畫。
- 注意：一定要用這個方法看動畫中途，不能只截一張圖。單張截圖當下瀏覽器會把畫面重算一次，和真正播出來的不一樣（曾經因此漏掉「放大鏡跑到搜尋列外面」的問題）。

## 截一張特定狀態的圖
```bash
node tools/shot.mjs /tmp/panel.png 1442 820 2 tests/motion/panel-open.js
```
- 用途：先做一段操作（例如打開標籤面板）再截圖。
- 參數：依序是「輸出檔」「寬」「高」「解析度倍率」「操作的檔案（可省略）」。手機版用 `390 844`。
- 解讀：印出「已存成」就是成功；如果頁面有程式錯誤，會另外印出「頁面錯誤」。

## 上架到 Cloudflare（這個版本的正式網址）
要先填好 `instance.config.json`（母版沒填，會停在這一步，不會上架）。先預演：
```bash
sh tools/deploy.sh --dry-run
```
確認沒問題再正式上架：
```bash
sh tools/deploy.sh
```
- 用途：把 `site/` 裡的網站，連同後台程式 `backend/worker.js`，傳到 Cloudflare Workers『Cloudflare 上跑程式的服務』。正式上架時，會把鑰匙圈裡的 PikPak 帳密以明碼帶進後台程式，網站才讀得到、播得了 PikPak 的影片。
- 參數：只有 `--dry-run`（預演）一種。都要在專案根目錄執行。
- 解讀：預演出現 `--dry-run: exiting now.` 代表設定與檔案都沒問題，而且沒有傳任何東西出去。正式上架成功會印出 `Deploy complete` 與版本代號。
- 注意：
  - 正式上架會**直接改動正式環境**。一定要先跑預演、看過結果再執行。
  - 要先執行過 `sh tools/dav-login.sh`（帳密存進鑰匙圈）。換了 PikPak 帳密，要重新上架一次。
  - 帳密只在上架的這幾秒寫進 `backend/pikpak-auth.js`，上架完自動換回空白。不要手動把帳密寫進那個檔案。
  - 不要直接用 `cf deploy` 正式上架：那樣後台沒有帳密，網站只會顯示示範資料。
  - 這個網站**不使用** Cloudflare 的密鑰設定，也**不接** Cloudflare Access『Cloudflare 的登入保護』。舊的 `tools/cf-secrets.sh` 已經不用了。
  - 不要改用 `wrangler deploy`，也不要另外新增 `wrangler.jsonc` 之類的設定檔。

## 檢查正式網站（上架之後跑一次）
```bash
SITE=https://正式網址/ node tests/run.mjs
```
- 用途：把「檢查首頁功能有沒有壞」的全部項目，直接對正式網址跑一遍。
- 參數：`SITE=` 後面換成別的網址，就檢查那個網址。不需要先開本機預覽。
- 解讀：最後一行是「全部通過」就代表正式網站的功能都正常。
  - 正式站是真的影片與真的會員時（原本的影視站 2026-11-17 起）：首頁有 11 項一定不會過（找片、排序、註冊視窗、側欄、直播輪播、連續點擊），它們找的是示範資料的標籤（例如「海邊」）與示範會員。看「沒通過」的是不是只有這幾組；播放頁的檢查應該全過。
- 注意：這只會讀取網站，不會改動任何東西。網站上的會員是示範功能，測試時的「註冊」只存在測試用的瀏覽器裡，不會留下任何資料。

## 在自己電腦上看「真實影片」的網站（網站＋後台）
```bash
node tools/dev.mjs
```
- 用途：啟動網站加後台，首頁會列出 PikPak 網路硬碟裡 Video 資料夾的影片，點進去可以播放。用瀏覽器開 `http://localhost:4175`。
- 參數：
  - 後面可加連接埠，例如 `node tools/dev.mjs 8091`。
  - 要讀別的資料夾：`PIKPAK_ROOT=/資料夾名稱 node tools/dev.mjs`。
  - 換一種送影片的方式：`MEDIA_MODE=redirect node tools/dev.mjs`（直連：影片從 PikPak 直接到瀏覽器）。不加就是轉送。
- 解讀：終端機出現「網站＋後台」就代表啟動成功。之後每一行是一次影片讀取：影片代號、讀取範圍、結果，206 代表正常。按 Ctrl+C 停止。
- 注意：
  - 要先執行過 `sh tools/dav-login.sh`。
  - 首頁的封面是直接讀影片取得的，所以打開首頁就會用到 PikPak 的流量。
  - 後台還沒有會員檢查，所以只接受這台電腦自己的連線。**不能拿它的結果當成「正式網站也能這樣用」**：正式網站需要先加上登入檢查。
  - 功能檢查 `node tests/run.mjs` 用的是示範資料的 `node tools/serve.mjs`（4173），不是這一個。

## 管理端（上下架、編輯、版位、標籤與系列、匯入）
在這台電腦上：
```bash
node tools/dev.mjs
```
打開 `http://localhost:4175/admin.html`。正式網站是 `https://正式網址/admin.html`。
- 用途：決定哪些影片出現在網站上、寫片名與介紹、設系列與標籤、排首頁主打與置頂、開關首頁區塊、匯入 PikPak 裡的新檔案；管理會員（註冊方式、邀請碼、核准、停用、重設密碼、設成管理員）；編輯首頁左側選單的分類；設定首頁推薦輪播（影片、順序、要不要自動換、每支幾秒）。
- 參數：不用。
- 解讀：影片的狀態有三種：草稿（剛匯入，觀眾看不到）、已上架、已下架（資料保留，觀眾看不到）。沒填的欄位沿用影片旁邊的 .nfo；季與集沒填、也沒有 .nfo 時，用檔名裡的 `S01_E01`。
- 同一個資料夾＝同一個系列（FR-038）：
  - 匯入時，檔名寫了季與集（`S01_E01`）的影片直接歸到那個資料夾的系列；資料夾還沒有系列，就用資料夾的名字建一個。匯入頁每一列會先寫出「第幾季第幾集，加入（或建立）系列「…」」。
  - 系列中的一集，分類、標籤與 AniList 的資料是整個系列共用的：在任何一集的編輯面板改（欄位旁邊寫著「整個系列共用」），同系列每一集一起變。
  - 不想讓某一支跟著系列：把它的形態選成「單支影片」。
- 注意：
  - 新放進 PikPak 的檔案，要重新整理管理端頁面、或按「重新讀取 PikPak」才會出現。儲存、上下架之後畫面拿到的是上一次讀到的檔案清單（FR-037：為了不讓每次儲存都等 PikPak）。
  - 這台電腦的資料存在 `.local/oo-video.sqlite`，和正式網站的資料是分開的。
  - 鑰匙圈裡有管理端密碼時要登入；沒有時這台電腦上直接進得去（只限這台電腦）。正式網站一定要密碼。

## 設定管理端的密碼（做一次就好，換密碼時再做）
```bash
sh tools/admin-login.sh
```
- 用途：把管理端的登入密碼存進這台 Mac 的鑰匙圈。上架時會換算成雜湊值帶進正式網站，正式網站不存密碼原文。
- 參數：不用。會問兩次密碼，輸入時畫面不會出現字。
- 解讀：出現「已存進鑰匙圈」就是成功。之後要重新上架一次，正式網站才會用新的密碼。

## 檢查管理端與會員有沒有壞（改完管理端、會員或後台之後跑）
```bash
node tests/admin-api.mjs
```
```bash
node tests/admin-ui.mjs
```
```bash
node tests/members-api.mjs
```
```bash
node tests/members-ui.mjs
```
- 用途：前兩個檢查管理端（後台 46 項、畫面 47 項，後台包含 FR-039「PikPak 的掃描結果每一台後台共用」；畫面包含「綁定直播」從待用的即時輸入挑、節目介紹與主播的自我介紹；兩個都包含 FR-037 的編輯速度與 FR-038 的「同一個資料夾歸同一個系列」）；後兩個檢查會員（後台 83 項、畫面 30 項：註冊、登入、觀看進度、改密碼、管理端的會員管理、一個帳號一個直播、即時輸入的清單、正在播的直播清單）。項數是 2026-11-17 的。直播的部分用的是假的 Cloudflare 回應，不連網。
- 參數：不用。都會自己準備暫時的資料庫，不會動到 `.local/oo-video.sqlite`；畫面的兩個會自己開伺服器（4176、4177）。
- 解讀：最後一行是「全部通過」就沒問題。
- 注意：都會連 PikPak（只讀，流量很少），要先執行過 `sh tools/dav-login.sh`。
- 管理端的兩個檢查用的是 PikPak 裡真的檔案。「同一個資料夾歸同一個系列」那幾項需要 PikPak 裡至少有兩個資料夾、各有兩支以上檔名寫了 `S01_E01` 的影片；沒有時會印出「…跳過」那一行，項數會變少，那不是通過。
- 管理端畫面的「儲存：清單上的片名變成系列名稱…」這一項以前時好時壞，2026-11-17 已修正（FR-031：在背景讀片長時用了舊資料）。現在這一項失敗就是真的有問題，不要用「再跑一次」帶過。

## 查哪些帳號有直播（一個帳號一個直播，FR-033）
```bash
sqlite3 -readonly .local/oo-video.sqlite "SELECT m.name, m.email, l.title, l.input_id, l.updated_at FROM lives l JOIN members m ON m.id = l.member_id ORDER BY l.created_at"
```
- 用途：列出這台電腦的開發用資料庫裡，哪些會員帳號綁了直播、綁的是哪一個直播輸入。
- 參數：不用。只讀，不會改資料。
- 解讀：一列是一個帳號的直播。`input_id` 是 Cloudflare Stream「即時輸入」的識別碼（32 個字）。同一個帳號不會出現兩列，同一個 `input_id` 也不會出現兩次；出現了就是資料庫的規則壞了。
- 正式站：到管理端「會員」看，名字旁邊有「直播：節目名稱」的就是有綁；按「直播設定」，選單選著的就是它綁的那一個即時輸入（顯示的是名字）。
- 注意：這裡查不到「現在有沒有在播」，也查不到開播金鑰（金鑰只在 Cloudflare 後台的「圖片 & Stream → 即時輸入」）。還沒跑過開發伺服器的資料庫沒有 `lives` 這張表，會回報找不到表。

## 不用真的開播，看首頁直播輪播的樣子（FR-033）
```bash
STREAM_FAKE=1 node tools/dev.mjs 4179
```
- 用途：在這台電腦上，把每個綁好的直播都當成「正在播」（312 人在看、畫面用示範圖），看首頁最上面的直播輪播與側欄的「直播」。不連 Cloudflare，不會產生觀看分鐘數。
- 參數：最後的數字是連接埠，避開平常開發用的 4175。
- 怎麼用：先開 `http://localhost:4179/admin.html` →「會員」→ 在一位會員那一列按「綁定直播」，從選單挑一個「示範用的即時輸入」（清單是空的時候，這個模式會自動放三個示範用的）；再開 `http://localhost:4179/`。綁幾位就有幾場，一場一條短線。
- 解讀：首頁最上面多一個直播輪播、側欄「直播」排在「動畫」上面就是正常。沒有綁任何直播時首頁和平常一樣。按「進入直播」會到直播頁，版面看得到；但播放網址是假的，按播放會寫「這場直播目前無法播放」，這是正常的。
- 注意：用的是這台電腦的開發用資料庫（`.local/oo-video.sqlite`），綁的示範用即時輸入會留在裡面，看完到管理端按「解除綁定」。片庫是真的 PikPak（只讀，會用到一點流量）。**這只能看樣子，不能證明真的直播接得上**：真的有沒有在播、人數、畫面，要實際用開播軟體推一次才知道。

## 把 Cloudflare Stream 的金鑰存進這台電腦（做一次就好，金鑰到期或換新時再做，FR-034）
```bash
sh tools/stream-login.sh
```
- 用途：把「建立即時輸入」要用的 Cloudflare 金鑰存進鑰匙圈（項目名稱 `服務名稱-cf-stream`）。只有 `tools/stream-inputs.mjs` 會讀它。
- 參數：不用。執行後貼上金鑰，會問兩次；貼上時畫面不會出現任何字。
- 金鑰怎麼來：自己到 Cloudflare 後台建立（`https://dash.cloudflare.com/profile/api-tokens` → Create Token）。填名字 → Policies 選「Start from scratch」（旁邊標著 Custom；沒有「Create Custom Token」這個按鈕，那是舊版畫面）→ 規則類型選 Account、資源只選放影視站的這一個帳戶 → 權限只加 Stream 的 Edit → Token expiration 設一個結束日期 → Continue to summary → Create Token。不要用「Read and write to Cloudflare Stream and Images」那個範本（多給了圖片的權限）。Cloudflare 只會顯示金鑰一次。
- 解讀：出現「已存進鑰匙圈」就是成功。
- 注意：**金鑰不要貼到對話、不要寫進任何檔案、不要放到網站後台。** 這把金鑰能刪掉帳戶裡所有直播與影片（Cloudflare 沒有更小的權限），所以只留在這台電腦。不用了就到同一個地方把它刪掉。

## 建立一批直播的即時輸入，交給管理端當待用清單（FR-034）
```bash
node tools/stream-inputs.mjs create 5 --dry-run
```
```bash
node tools/stream-inputs.mjs create 5
```
```bash
node tools/stream-inputs.mjs list
```
```bash
node tools/stream-inputs.mjs sync
```
- 用途：第一個是預演（只印出會送什麼）；第二個真的在 Cloudflare 建立 5 個即時輸入，再把 Cloudflare 上全部的即時輸入交給正式網站的管理端；第三個只列出 Cloudflare 上現有的；第四個只把現有的清單再交一次（例如在 Cloudflare 後台手動新增或刪除之後，或建立時網站還沒上架）。
- 參數：`create` 後面的數字是要建幾個（1 到 20）。`sync` 也可以加 `--dry-run`。後面加 `--site http://localhost:4175` 是交給這台電腦的開發伺服器，不碰正式網站。
- 解讀：新的名字是 `服務名稱-live-01`、`02`…，接在現有的最大號碼後面。最後一行「待用 N 個、已綁給帳號 M 個」是網站收下之後的結果。管理端的頁面要重新整理，「會員 → 綁定直播」的選單才看得到新的。
- 開播金鑰在哪：工具不印、不存。到 Cloudflare 後台「圖片 & Stream → 即時輸入」，點進同名的那一個看。
- 注意：**第二個會在 Cloudflare 的正式帳戶新增東西，要先跑預演給使用者看，使用者同意才執行。** 要先執行過 `sh tools/stream-login.sh`（Cloudflare 的金鑰）與 `sh tools/admin-login.sh`（管理端的密碼，交給網站時登入用）。這支工具只會建立與列出，不會修改或刪除；要刪即時輸入、重發開播金鑰，到 Cloudflare 後台做，做完跑一次 `sync`。出現「網站還沒有待用清單這個功能」代表這一版還沒上架，上架後跑 `sync`。

## 檢查「建立即時輸入」的工具有沒有壞（改完 tools/stream-inputs.mjs 或後台的即時輸入清單之後跑）
```bash
node tests/stream-inputs.mjs
```
- 用途：22 項（2026-11-17）。用這台電腦上假的 Cloudflare 與暫時的網站，實際執行工具：預演不建立任何東西、建立時送的內容對不對、清單有沒有交給網站、出錯時有沒有停下來說明，以及印出的內容裡沒有開播金鑰、Cloudflare 的金鑰、管理端密碼。
- 參數：不用。自己開假的 Cloudflare 與開發伺服器（4178），不用鑰匙圈，不連 Cloudflare、不連 PikPak、不碰正式網站。
- 解讀：最後一行「22 項通過，0 項沒過」就沒問題。
- 注意：這不能證明真的 Cloudflare 會接受；真的金鑰、真的帳戶只有實際執行 `list` 才知道。

## 查一個直播輸入現在有沒有在播（不用金鑰）
```bash
curl -s https://這個版本的Stream客戶子網域/這裡換成直播輸入識別碼/lifecycle
```
- 用途：直接問 Cloudflare Stream 這個直播輸入的狀態。網站後台問的就是這個網址（`backend/streams.js`）。
- 參數：直播輸入識別碼（32 個字），在 Cloudflare 後台「圖片 & Stream → 即時輸入」點進去，右邊的「即時輸入識別碼」。（管理端現在顯示的是名字，不顯示識別碼。）
- 解讀：`"live":true` 是正在播，`"live":false` 是沒有在播；`videoUID` 是這一場的影片代號（沒在播是 `null`）。
- 注意：前面那一段 `customer-…cloudflarestream.com` 是這個 Cloudflare 帳號的客戶子網域，寫在 `backend/stream-config.js`。網站後台問到的結果會記 15 秒，所以開播或停播後，最慢要 15 秒再重新整理首頁才會變。

## 檢查聊天室有沒有壞（改完 backend/chat-room.js 或聊天室的入口之後跑）
```bash
node tests/chat-api.mjs
```
- 用途：33 項（2026-11-17，含「聊天室裡現在有幾個人」的通知）。把真的聊天室程式放進 miniflare『Cloudflare 官方的本機執行環境，和正式站同一個引擎』跑，幾個人連上去照規則走一遍：發言、訪客只能看、太長與太快、歷史訊息、刪除、停用的會員、只留 200 則、換一場清空，以及後台入口的把關。
- 參數：不用。不用開伺服器、不連網、不動任何資料庫，大約十幾秒。
- 解讀：最後一行是「全部通過」就沒問題。
- 注意：這驗的是聊天室的規則，**驗不到正式站上的聊天室有沒有開通**。上架後要有直播在播、實際進直播頁說一句話才算數。直播頁上聊天室面板的檢查在 `node tests/run.mjs` 裡（用假的連線）。

## 在這台電腦上試聊天室（要兩個人對話時）
```bash
STREAM_FAKE=1 node tools/dev.mjs 4179
```
- 用途：和上面「不用真的開播，看首頁直播輪播的樣子」是同一個指令。直播頁右邊的聊天室在這台電腦上也是真的會通：開發伺服器會在第一次有人連聊天室時，用 miniflare 把聊天室開起來。
- 怎麼用：照上面那一項綁好一場假的直播，進直播頁。用兩個不同的瀏覽器（或一個一般視窗、一個無痕視窗）各登入一個會員，就能互相說話。
- 注意：聊天內容只在記憶體裡，關掉開發伺服器就沒有了。這台電腦的聊天室讀不到會員資料，所以「停用的會員不能再發言」在這裡不會生效。

## 更新直播播放元件（hls.js，要換版本的時候才做）
```bash
mkdir -p /tmp/hlsjs && cd /tmp/hlsjs && npm pack hls.js@1.7.4 && tar -xzf hls.js-1.7.4.tgz
```
```bash
node tools/vendor-hlsjs.mjs /tmp/hlsjs/package
```
- 用途：把開源的 hls.js 放進 `site/vendor/hlsjs/`。直播頁在瀏覽器內建播不了直播、或內建播到出錯時才會用到它（FR-033 第 13 節）。
- 參數：第一行的 `1.7.4` 換成要用的版本；第二行給解開後的 `package` 資料夾。
- 解讀：出現「已放進 site/vendor/hlsjs/」與版本、大小、指紋就是成功。
- 注意：第一行會從 npm 下載檔案，**下載前要先問使用者**。換版本後把 `site/js/live.js` 說明裡的版本一起改，跑 `node tests/run.mjs`，再實際播一次（用公開的 HLS 測試影片，或真的開播）。要用完整版 `hls.min.js`，不能用精簡版：Cloudflare 的直播聲音是獨立的一軌。

## 更新字幕元件（JASSUB 與中日文字型，要換版本的時候才做，FR-040）
```bash
mkdir -p /tmp/jassub && cd /tmp/jassub && npm init -y && npm install --ignore-scripts jassub@2.5.38 wawoff2@2
```
```bash
cd /tmp/jassub && curl -L -o NotoSansCJKtc-Regular.otf https://github.com/notofonts/noto-cjk/raw/main/Sans/OTF/TraditionalChinese/NotoSansCJKtc-Regular.otf && curl -L -o LICENSE-font.txt https://github.com/notofonts/noto-cjk/raw/main/Sans/LICENSE
```
```bash
cd /tmp/jassub && node -e "require('/tmp/jassub/node_modules/wawoff2').compress(require('fs').readFileSync('NotoSansCJKtc-Regular.otf')).then(b=>require('fs').writeFileSync('NotoSansCJKtc-Regular.woff2',b))"
```
```bash
node tools/vendor-jassub.mjs /tmp/jassub /tmp/jassub/NotoSansCJKtc-Regular.woff2 /tmp/jassub/LICENSE-font.txt
```
- 用途：把開源的 JASSUB（把 libass 編譯成瀏覽器能跑的版本，專門畫 .ass 字幕）與思源黑體繁中版放進 `site/vendor/jassub/`。播放頁只在影片有字幕、而且按了播放之後才載入它們。
- 參數：第一行的 `2.5.38` 換成要用的版本。字型不換的話，第二、三行可以跳過，最後一行的字型改給 `site/vendor/jassub/cjk.woff2` 與 `site/vendor/jassub/LICENSE-font.txt`（先複製到別處再給）。
- 解讀：出現「已放進 site/vendor/jassub/」與各檔案大小、字型指紋就是成功。2026-11-17 這一版：字型 `cjk.woff2` 10.9 MB，指紋 `c328d3bd…8427`。
- 注意：
  - 第一、二行會從 npm 與 GitHub 下載檔案，**下載前要先問使用者**。轉字型約 40 秒。
  - 換版本後把 `site/js/subs.js` 說明裡的版本一起改，跑 `node tests/run.mjs` 與 `node tests/subs-api.mjs`，再在瀏覽器實際播一支有字幕的影片（字有沒有出現、播放器的字幕按鈕開關與換語言、控制列出現時字幕有沒有讓位）。
  - 字型用的是完整版（繁中、簡中、日文的字都有），所以有 10.9 MB。觀眾第一次看有字幕的影片時下載一次，之後瀏覽器會記著。

## 檢查字幕有沒有壞（改完字幕、後台送檔案或片庫清單之後跑，FR-040）
```bash
node tests/subs-api.mjs
```
- 用途：24 項。字幕檔名認語言（繁中、簡中、日文、英文、雙語、認不出來）、片庫清單帶著字幕而且沒有檔名、訪客拿不到字幕、會員拿得到原本的內容、圖片的網址拿不到字幕、影片下架後會員拿不到它的字幕。
- 參數：不用。PikPak 是這台電腦上假的（不連網、不用流量），資料庫是暫時的。
- 解讀：最後一行是「全部通過」就沒問題。
- 注意：播放頁那一半（字幕軌、字幕按鈕、記住選擇）在 `node tests/run.mjs` 裡；**字真的畫出來**這兩個都驗不到，要在瀏覽器裡實際播一次（或跑下一則的 `tests/subs-ui.mjs`）。

## 檢查 MKV 內建字幕、後製字幕有沒有壞（改完 site/js/mkv.js、backend/mkvsubs.js、site/js/subs.js、site/js/pgs.js、管理端的字幕之後跑，母版-FR-008）
```bash
node tests/mkv-subs-api.mjs
```
```bash
node tests/subs-ui.mjs
```
```bash
node tests/subs-admin-ui.mjs
```
```bash
node meta-tests/risk/mkv-subs-rules.mjs
```
```bash
node meta-tests/risk/subs-ui-rules.mjs
```
- 用途：
  - 第一個（後台，79 項，約一分鐘）：PikPak 與 R2 的 MKV 都查得到內建字幕；外掛與內建並列、撞名加「（內建）」；PGS 列出來但後台不送；只讀需要的那幾段；抽出來和原稿一模一樣；字型；抽好記成 ready；另一台後台從 R2 拿；以前抽好的（舊的目錄、資料庫沒有紀錄）掃描時就記成 ready；管理端請後台抽、交瀏覽器抽好的（大小不同、字型沒交齊都不收）；網址帶版本、換了 .ass 網址就變；訪客、下架；查的時候有時間限制、逾時不記成沒有字幕、舊版本的結果升級時不會先不見。
  - 第二個（播放頁，24 項，約一分鐘，真的在無畫面的瀏覽器裡播）：抽好的直接拿、不出現提示；後台給不出來時瀏覽器自己讀（先附近、再完整）；後台一直不回；PGS 的方塊在對的時間、位置、顏色，兩句之間是空的、拖進度也對；外掛優先；都讀不到時的提示與「再試一次」。加 `--shots` 會存幾張畫面，印出位置。
  - 第三個（管理端，25 項，約一分鐘）：背景準備一律請網站抽（不用這台電腦的流量）；網站讀不到時「用這台電腦準備」（瀏覽器讀好交上去）；編輯面板「字幕」一段的每一種說明；加入字幕檔自動命名；「R2 檔案」頁一次加好幾個字幕檔的配對。加 `--shots` 會存畫面。
  - 後兩個是「檢查的檢查」：把規則一條一條改壞，確認上面的檢查抓得到（各約五分鐘）。
- 參數：都不用。要先裝 ffmpeg（測試影片是現做的，PGS 是自己寫最小的 .sup 再用 ffmpeg 封裝）。不連 PikPak、不連 Cloudflare：假的 WebDAV、模擬的 R2、暫時的資料庫；伺服器的連接埠跟作業系統要沒人用的。
- 解讀：每一個最後一行是「全部通過」就沒問題。
- 注意：macOS 遊戲模式開著時（全螢幕玩遊戲），無畫面瀏覽器會被壓慢，第二、三個可能出現假的 ✗；先查 `/usr/bin/log show --last 1h --style compact --predicate 'process == "gamepolicyd" AND eventMessage CONTAINS "Game mode status is now"'`，最後一筆是 `on` 就是開著。

## 看每一支影片有哪些字幕、內建的準備好了沒（母版-FR-008）
```bash
curl -s https://正式網址/api/catalog.js | sed 's/^window.OO_CATALOG = //; s/;$//' | node -e 'let s="";process.stdin.on("data",(d)=>s+=d).on("end",()=>{const c=JSON.parse(s);const ser=new Map((c.series||[]).map((x)=>[x.id,x.name]));let n=0;for(const v of c.videos){if(!v.subs)continue;n++;console.log((ser.get(v.series)||v.title||"未命名影片")+(v.episode!=null?" 第 "+v.season+" 季第 "+v.episode+" 集":"")+"："+v.subs.map((x)=>x.label+"（"+(x.from==="mkv"?(x.format==="pgs"?"內建圖片字幕":x.ready?"內建・已準備好":"內建・還沒準備"):"外掛")+"）").join("、"))}console.log("有字幕的影片："+n+" 支；沒有字幕的："+(c.videos.length-n)+" 支")})'
```
- 用途：一眼看出每一支影片的字幕清單（順序就是播放頁選單的順序，第一個是預設）、內建的文字字幕準備好了沒。
- 參數：不用（字幕清單不用登入就拿得到；字幕的內容才要會員）。要看這台電腦的開發伺服器，把網址換成 `http://localhost:4175/api/catalog.js`。
- 解讀：「內建・還沒準備」的，打開管理端開著，背景會一支一支準備；或觀眾第一次看時自動準備。一直準備不好的，看管理端那一支的「字幕」一段寫的原因。
- 注意：只讀。清單裡沒有檔名。

## 看資料庫記著哪幾支的內建字幕抽好了（母版-FR-008）
```bash
cf d1 query 資料庫代號 --sql "SELECT key, json_each.key AS video, json_each.value AS version FROM meta, json_each(meta.value) WHERE meta.key = 'subs_ready'"
```
- 用途：查正式站資料庫裡「抽好了」的紀錄（影片代號 → 抽的是哪一版：檔案大小-修改時間）。
- 參數：資料庫代號用 `cf d1 list` 查（在沒有 `cloudflare.config.ts` 的資料夾執行，見「上架到 Cloudflare」那一則的注意）。這台電腦的開發資料庫改用：`sqlite3 -readonly .local/oo-video.sqlite "SELECT value FROM meta WHERE key = 'subs_ready'"`。
- 解讀：一列一支影片。影片檔換了（大小或修改時間不同）之後，舊的那一版不算，要重新準備。抽好的檔案在 R2 的 `mkvsubs/影片代號/大小-修改時間/`（`t軌道.ass`、`f第幾個` 字型、`index.json`；`index.json` 的 `by` 是 `server` 後台抽的、`admin` 管理員的瀏覽器交的）。
- 注意：只讀。不要手動改這一格：要重新準備某一支，換一個版本的檔案就好（或刪 R2 那一版的資料夾；刪除要先問使用者）。

## 把影片放進 R2（獨立的上片管線，不經過 PikPak，FR-041）
```bash
node tools/r2-upload.mjs put "/路徑/作品資料夾" --dry-run
```
```bash
node tools/r2-upload.mjs put "/路徑/作品資料夾"
```
```bash
node tools/r2-upload.mjs list
```
```bash
node tools/r2-upload.mjs sync
```
- 用途：R2 是 Cloudflare 的檔案儲存。放在 R2 的影片是另一條線：不放 PikPak、不走管理端的「從 PikPak 匯入」，播放時一律由網站送出（沒有直連）。第一個是預演（只列出會傳哪些檔案，不連網站）；第二個真的上傳，傳完自動請網站登記成草稿；第三個只列出 R2 裡現有的檔案；第四個只請網站重新讀一次 R2（在別的地方增刪過檔案之後用）。
- 參數：作品資料夾是這台電腦上的一個資料夾，裡面的擺法和 PikPak 的影片資料夾一樣（下面「影片旁邊要放的檔案」）：影片、`logo.webp`、`banner.jpg`、`poster.webp`、`影片檔名_Thumbnail.webp`、`影片檔名.tc.ass`、`.nfo`。資料夾的名字會變成 R2 裡的資料夾名字，也是新系列的名字；要換名字加 `--as 名字`。`--force` 是已經有的也重傳。後面加 `--site http://localhost:4175` 是傳給這台電腦的開發伺服器（模擬的儲存桶在 `.local/r2`），不碰正式網站。
- 解讀：最後一行「R2 裡共 N 個檔案（大小），其中影片 M 支；這次新登記 K 支草稿」。到管理端的「影片」找片名旁邊有「R2」的（搜尋框打 R2 也找得到），確認後自己上架。中斷了就再執行一次同樣的指令：已經傳好、大小一樣的會跳過。
- 注意：**第二個會把檔案寫進 Cloudflare 的正式儲存桶，要先跑預演給使用者看，使用者同意才執行。** 要先執行過 `sh tools/admin-login.sh`（工具用管理端密碼登入網站；不需要 Cloudflare 的金鑰）。正式網站要先上架含 FR-041 的版本才有這個入口。只傳資料夾直接裡面的檔案，子資料夾不傳。工具不會刪除任何東西；要刪到管理端的「R2 檔案」頁（下一段）。同樣的上傳也可以直接在那一頁用網頁做。
- 費用：R2 每月免費 10 GB 儲存（整個帳號所有儲存桶合計）。超過的每 GB 每月 0.015 美元，不足 1 GB 算 1 GB。帳號目前用了多少：`cf r2 buckets metrics list`（只讀，單位是位元組）。

## 看某個 R2 作品現在用哪一張橫幅與總封面（FR-051）
```bash
node tools/r2-upload.mjs list
```
- 用途：列出 R2 裡的每個檔案。整部作品共用的橫幅、總封面（直式），後面會標「← 整部作品的橫幅」「← 整部作品的總封面」。
- 參數：不用。先執行過 `sh tools/admin-login.sh`（用管理端密碼登入網站）。後面加 `--site http://localhost:4175` 是看這台電腦的開發伺服器。
- 解讀：
  - 標了「（有好幾張，這張沒用到）」的，代表同一種有好幾張，網站只用名字排第一的那張。到管理端「R2 檔案」頁的那一格按「換一張」放一次，多的會一起刪掉。
  - 檔名以影片檔名開頭的圖（例如 `作品_S01_E02_banner.jpg`）不會被標出來：那是那一集自己的，網站在那一集優先用它。
  - 沒有標「總封面」的作品，首頁的作品卡片是用橫幅裁成直式。
- 注意：只讀，不會改任何東西。要放、換、移除，到管理端「R2 檔案」頁每個作品標題下面的兩格。

## 在管理端的網頁上傳、刪除、管理 R2 的檔案（FR-042）
```bash
node tools/dev.mjs
```
- 用途：管理端側欄的「R2 檔案」那一頁（正式站是 `https://正式網址/admin.html#/r2`；上面的指令是在這台電腦開起來試，網址 `http://localhost:4175/admin.html#/r2`，用的是模擬的儲存桶 `.local/r2`，不碰正式的）。
- 上傳：按「上傳作品資料夾」選這台電腦上的一個作品資料夾（擺法同上一段），或按「加檔案」只加幾個檔案到某個作品。選好之後先列出會傳什麼，確認「作品資料夾的名字」，按「開始上傳」才傳。傳完自動登記成草稿，到「影片」確認後再上架。
- 刪除：每個檔案、每個作品旁邊都有垃圾桶。按了先展開一條確認，寫明會刪掉什麼，按裡面的「刪除」才真的刪。刪影片檔會連同片庫裡那一支一起移除；它的縮圖、字幕要另外刪，或直接刪整個作品。
- 解讀：影片那一列右邊是它在片庫裡的狀態（草稿、已上架…）；寫「還沒登記」的按「重新同步」。頁首那一條是片庫用掉的空間和每月免費 10 GB 的比例。上一個動作的結果會留在頁面上方（綠色是成功，紅色是沒完成，裡面寫原因）。
- 注意：**刪了救不回來，R2 沒有資源回收筒。** 上傳期間不要關掉或重新整理頁面（可以切到管理端的別頁）；取消或中斷之後，再選一次同一個資料夾只會傳剩下的。正式網站要先上架含 FR-042 的版本才有這一頁。

## 檢查 R2 有沒有壞（改完 backend/r2.js、後台送檔案、上片工具或管理端的來源標示之後跑，FR-041）
```bash
node tests/r2-api.mjs
```
```bash
node tests/r2-tool.mjs
```
```bash
node tests/r2-ui.mjs
```
```bash
node tests/r2-worker.mjs
```
```bash
node meta-tests/risk/r2-rules.mjs
```
- 用途：第一個是後台（98 項，2026-11-17）：上傳的把關、分段上傳、同步登記成草稿、來源標籤、拖進度、刪除檔案與整個作品、和 PikPak 那一條線互不影響。第二個實際執行上片工具（24 項）。第三個用無畫面的瀏覽器看管理端的「R2」標示、在「R2 檔案」頁實際上傳、取消、刪除，並真的在播放頁播一支 R2 的影片（45 項）。第四個用和正式站相同的引擎跑正式站的後台入口（21 項）。第五個是「檢查的檢查」（17 項）：把 16 條把關規則一條一條改壞，確認第一個抓得到。
- 參數：都不用。全部不連 Cloudflare、不連 PikPak、不碰正式網站：假的 PikPak 或故意連不上、模擬的 R2 儲存桶、暫時的資料庫。第二個自己開 4180、4181；第三個自己開 4182，加 `--shots` 會把畫面存到 `Docs/preview/`。第五個約兩分鐘。
- 解讀：最後一行「全部通過」就沒問題。第五個如果說「找不到要改壞的那一行」，代表規則的寫法改過了，要跟著更新 `meta-tests/risk/r2-rules.mjs` 裡的清單。
- 注意：這些不能證明正式的儲存桶與正式網站沒問題（上架後要實際傳一個檔案才知道）。影片是檢查當場做的假資料，不代表幾百 MB 的真影片送起來順不順。

## 替影片加隱形水印：用「OO 水印」應用程式（FR-043、FR-045）
```bash
open "apps/OO 水印.app"
```
```bash
sh tools/build-wm-app.sh
```
- 用途：隱形水印是 R2 影片的可選項目。要加的影片不從網頁上傳，改用這台 Mac 上的「OO 水印」應用程式：選一個作品資料夾（或拖進視窗）→ 它列出要處理哪幾支、大約多久 → 按「開始處理」→ 先在 Mac 上做成「每位會員各一份」的版本，再把圖片字幕、原片、兩個版本一起傳上去，啟用隱形水印後**直接上架** → 完成時跳通知。沒有縮圖的影片自動從影片裡截一張（影片檔名_Thumbnail.jpg）一起傳（FR-045）。第一個指令是打開它（在 Finder 裡雙擊 `apps/OO 水印.app` 也一樣）；第二個是改了原始碼（`apps/wm/OOWatermark.swift`）之後重新做一次。
- 參數：不用。作品資料夾的擺法和網頁上傳一樣（下面「影片旁邊要放的檔案」）；資料夾的名字就是 R2 裡的名字，也是新系列的名字。
- 解讀：畫面最上面那一塊永遠只講「現在要做的事」和一個按鈕。資料夾裡的影片都已經有水印、但還缺縮圖、還是草稿或有新的圖片字幕時，會寫還要做什麼，按「補上」幾秒就好（不重做水印）。下面的清單：選了資料夾時是這個資料夾的影片（要處理／已經有水印，跳過／處理中 %／完成／沒有做完）；沒選時是網站上已經有隱形水印的影片。處理中 Dock 上的圖示顯示百分比。
- 注意：處理時要讓 Mac 開著、不要關掉這個程式（關掉視窗會繼續做；結束程式會先問）。按「停止」會停在這一支，沒做完的不會啟用，下次選同一個資料夾會接著做。一集 24 分鐘約 30 到 40 分鐘。需要 ffmpeg、`.local/wm-lab`（藏記號的工具）、鑰匙圈裡的管理端密碼（`sh tools/admin-login.sh`）。做好的直接上架，片名照 .nfo（沒有就是「未命名影片」），之後一樣可以在管理端改或下架；管理員按過「下架」的不會被自動上架回去。網頁上傳的影片沒有水印、網頁上也打不開；做好的可以在管理端「R2 檔案」關掉、再打開、清掉分段。正式網站要先上架含 FR-043 的版本才能用（沒上架時程式會寫明）。第一次打開時 macOS 會問能不能發通知。

## 查外流的影片是哪位會員的（FR-043）
```bash
node tools/wm-process.mjs status
```
```bash
node tools/wm-process.mjs identify "/路徑/外流的影片.mp4" 影片代號
```
- 用途：第一個列出網站上有隱形水印的影片與代號（只讀）。第二個讀外流影片每一段藏的記號，交給網站和每位會員該有的順序比對。
- 參數：影片代號是第一個指令列出來的 12 個字（外流的是哪一集要自己先認出來）。後面加 `--site http://localhost:4175` 是查這台電腦的開發伺服器。
- 解讀：最後一行是結論。「是『某某』的那一份」：證據夠。「超過門檻的不只一位」：可能是幾個人的影片拼起來的，這幾位都有嫌疑。「證據不夠」：片段太短（一般要 2 到 3 分鐘以上）、不是這一集、沒有藏記號、或畫質太差。上面幾行的數字是「離亂猜幾個標準差」，要超過「可信的門檻」才算數。
- 注意：只讀，不會改網站上的任何東西。這是追查用的線索，不是法律上的證明；只有啟用了水印之後才看過的會員查得到。資料庫 `meta` 表裡的 `wm_secret` 是對出人的鑰匙，不能刪、不能換。

## 不用應用程式處理水印、檢查水印有沒有壞（FR-043）
```bash
node tools/wm-process.mjs put "/路徑/作品資料夾" --dry-run
```
```bash
node tests/wm-api.mjs
```
```bash
node tests/wm-app.mjs
```
```bash
node tests/wm-ui.mjs
```
```bash
node tests/wm-e2e.mjs
```
```bash
node meta-tests/risk/wm-rules.mjs
```
- 用途：第一個是預演（列出要處理哪幾支、大約多久，不處理也不上傳；去掉 `--dry-run` 就真的做，和應用程式做的一樣）。第二個是後台的檢查（58 項）。第三個用應用程式的檢查模式照按鈕的流程真的跑一次：選資料夾、處理、上傳、啟用，以及處理到一半按停止（15 項，約 4 分鐘；要先 `sh tools/build-wm-app.sh`）。第四個用無畫面瀏覽器走一遍管理端與播放頁（22 項，約 4 分鐘）。第五個真的藏記號、讓兩位會員各存一份、做盜錄處理後校驗出是誰（約 7 分鐘）。第六個是檢查的檢查（9 條把關規則改壞，確認第二個抓得到）。
- 參數：都不用。第三到第五個自己開 4188、4186、4184，需要 ffmpeg 與 `.local/wm-lab`，沒有就略過。全部不連 Cloudflare、不連 PikPak、不碰正式網站。
- 解讀：最後一行「全部通過」就沒問題。
- 注意：第三到第五個會用到這台 Mac 的顯示晶片，要一個一個跑；「檢查的檢查」最好單獨跑。

## 隱形水印實測（只在這台電腦上試，還不是網站的功能）
```bash
node tools/wm-lab/run.mjs wingit
```
```bash
node tools/wm-lab/summary.mjs wingit hero
```
```bash
.local/wm-lab/venv/bin/python tools/wm-lab/compare.py .local/wm-lab/out/hero/clip.mp4 .local/wm-lab/out/hero/A.mp4 25 .local/wm-lab/out/hero/cmp/t25.png --box 620x400+1300+80
```
- 用途：試「每位會員一份隱形水印」行不行得通。做法是每支影片做兩版（A、B，藏的記號相反、肉眼看不出差別），切成 4 秒一段，每一段依會員編號挑 A 或 B；拿到外流的影片後逐段讀回是 A 還是 B，就知道是誰。第一個指令把整個流程跑一遍：藏記號、組出某位假想會員的影片、量畫質、做 14 種模擬盜錄（重新壓縮、縮小、裁邊、調色、螢幕錄影、翻轉…）、逐一讀回。第二個把結果整理成表。第三個做一張對照圖（原片、藏了記號、差別放大 20 倍）。
- 參數：片名是 `.local/wm-lab/out/片名/`，裡面要先有一支 `clip.mp4`（測試用的母片，兩分鐘左右）。第一個後面可以加只跑哪幾步，例如 `detect,report`。第二個加 `--md` 輸出成文件用的表格。第三個的參數是：母片、藏了記號的影片、第幾秒、輸出的圖；`--box 寬x高+左+上` 是只看畫面的哪一塊。
- 解讀：表裡每一列是一種盜錄的做法。「判斷正確」是幾段裡判斷對幾段；「最弱一段」「平均」是分數離 0 多遠（+1 完全是 A、−1 完全是 B、0 看不出來）；「不可靠」是分數低到和沒藏記號的影片差不多的段數——這種段落就算剛好判斷對，實際追查時也不能算數。右邊兩欄是「如果一段改成 2 秒、1 秒」的結果。
- 東西在哪：程式在 `tools/wm-lab/`（`wm.py` 藏與讀、`attacks.mjs` 模擬盜錄、`run.mjs` 整個流程、`summary.mjs` 整理、`compare.py` 對照圖）。工具與素材都在 `.local/wm-lab/`（只在這台電腦，約 2 GB）：`videoseal/` 是 Video Seal 的程式（Meta 公開，MIT 授權）、`ckpts/` 是它的模型檔、`venv/` 是獨立的 Python 環境、`source/` 是兩支公開授權的測試動畫（Blender 的《HERO》與《WING IT!》，CC BY 4.0）、`out/` 是結果。不要了把 `.local/wm-lab` 整個刪掉即可；ffmpeg 是用 Homebrew 裝的，要移除是 `brew uninstall ffmpeg`。
- 注意：全部只在這台電腦上跑，不連網路、不碰 PikPak、R2 與正式網站。一支兩分鐘的影片整個流程約 25 分鐘。讀記號時「每幾格讀一格」不要用 2 或 4：壓縮後的畫格是四格一個週期，會剛好只讀到被壓得比較兇的那幾格，分數假性偏弱（2026-11-18 踩過）。模擬不了「拿手機對著螢幕翻拍」，那個要真的拍。

## 看播放熱度：播放頁的「推薦影片」照什麼排（FR-044）
```bash
curl -s https://正式網址/api/catalog.js | sed 's/^window.OO_CATALOG = //; s/;$//' | node -e 'let s="";process.stdin.on("data",(d)=>s+=d).on("end",()=>{const c=JSON.parse(s);const by=new Map(c.videos.map((v)=>[v.id,v]));const ser=new Map(c.series.map((x)=>[x.id,x.name]));const hot=c.hot||[];hot.forEach((id,i)=>{const v=by.get(id);console.log(i+1,(ser.get(v.series)||v.title||"未命名影片")+(v.episode!=null?" 第 "+v.episode+" 集":""))});if(!hot.length)console.log("沒有熱度資料：還沒有會員看過，或正式站還沒上架 FR-044")})'
```
- 用途：列出正式站現在的熱門順序（看過的會員最多的在第 1 名）。播放頁的推薦區先放熱門的作品（最多 4 部），剩下的位置隨機補。
- 參數：不用。要看這台電腦的開發伺服器，把網址換成 `http://localhost:4175/api/catalog.js`。
- 解讀：一行一支影片。同一部作品的好幾集都上榜時，推薦區只會出現那部作品一次（推會員看到一半的那一集，沒看過就推第一集）。這份清單只有順序，網站本來就不給人數、也不給是誰看的；要看人數到管理端。
- 注意：只讀。熱度是「有觀看進度紀錄的會員數」：開始播放過、或按過「已看過」就算，不分看了多久；會員很少的時候，一兩個人就能改變順序。

## 看哪些 MKV 還沒查內建字幕（母版-FR-009：點開才查）
```bash
curl -s http://localhost:4175/api/catalog.js | sed 's/^window.OO_CATALOG = //; s/;$//' | node -e 'let s="";process.stdin.on("data",(d)=>s+=d).on("end",()=>{const c=JSON.parse(s);const ser=new Map(c.series.map((x)=>[x.id,x.name]));const todo=c.videos.filter((v)=>v.probe);const mkv=c.videos.filter((v)=>v.ext==="mkv");const by=new Map();for(const v of todo){const k=ser.get(v.series)||v.title||"未命名影片";by.set(k,(by.get(k)||0)+1)}for(const [k,n] of by)console.log(k,"還沒查",n,"支");console.log("已上架的 MKV",mkv.length,"支，還沒查",todo.length,"支")})'
```
- 用途：看已上架的 MKV 裡，有幾支還沒有人打開過（所以還不知道裡面有沒有字幕）。
- 參數：上面是這台電腦的開發伺服器；看正式站把網址換成那個版本的網址（`instance.config.json` 的 `domain`）加 `/api/catalog.js`。
- 解讀：照作品列出還沒查的支數。第一次有人打開那一集時就會查，查好之後就不會再出現在這裡。舊版本查過的（要升級重查的）也算在「還沒查」，但它原本的字幕照樣列著。
- 注意：只讀。清單只有已上架的影片；草稿、已下架的看管理端（「字幕」一段寫「還沒查」）。

## 看掃描結果裡的內容（資料庫裡是壓縮過的，母版-FR-009）
```bash
sqlite3 -readonly .local/oo-video.sqlite "SELECT value FROM meta WHERE key = 'scan'" | node -e 'let s="";process.stdin.on("data",(d)=>s+=d).on("end",async()=>{const { unpack }=await import("./backend/pack.js");const raw=s.trim();if(!raw){console.log("資料庫裡還沒有掃描結果");return}const d=JSON.parse(await unpack(raw));console.log("掃描時間",new Date(d.at).toISOString(),"；影片",d.videos.length,"支；存的大小",raw.length,"字元",raw.startsWith("gz1:")?"（壓縮過）":"（沒壓縮，母版-FR-009 之前存的）")})'
```
- 用途：確認資料庫裡共用的那份 PikPak 掃描結果是什麼時候的、有幾支、有沒有壓縮。R2 的同步結果把 `'scan'` 換成 `'r2_scan'`。
- 參數：在專案資料夾執行（要讀 `backend/pack.js`）。上面是這台電腦的開發資料庫。正式站：用 `cf d1 query 資料庫代號 --sql "SELECT length(value), substr(value, 1, 4) FROM meta WHERE key = 'scan'"`（資料庫代號用 `cf d1 list` 查，在沒有 `cloudflare.config.ts` 的資料夾執行）只看大小與開頭；要看掃描時間，到管理端「狀態」頁的「影片來源」。
- 解讀：`gz1:` 開頭的是壓縮過的；以前沒壓縮的（`{` 開頭）照樣讀得懂，下一次掃描就會換成壓縮的。
- 注意：只讀。不要手動改這一格：它是快取，改壞了後台會重新掃描 PikPak；要更新請在管理端按「重新讀取 PikPak」。

## 看側欄的名稱改了哪些（FR-048）
```bash
curl -s https://正式網址/api/catalog.js | sed 's/^window.OO_CATALOG = //; s/;$//' | node -e 'let s="";process.stdin.on("data",(d)=>s+=d).on("end",()=>{const c=JSON.parse(s);const def={top:"首頁",videos:"影片",shorts:"直式短片",group:"分類",live:"直播"};const l=c.labels;if(!l){console.log("清單裡沒有 labels：正式站還沒上架 FR-048");return}for(const k in def)console.log(def[k],"→",l[k]?l[k]+"（改過）":"沒改，用預設")})'
```
- 用途：確認管理端「側欄名稱」改了之後，網站拿到的是哪些名稱。
- 參數：不用。要看這台電腦的開發伺服器，把網址換成 `http://localhost:4175/api/catalog.js`。
- 解讀：一行一個固定項目。「沒改，用預設」代表網站顯示原本的名稱。分類（動畫、短片…）的名稱不在這裡，在清單的 `categories`。
- 注意：只讀。

## 看哪些影片用了第一幀當縮圖、還有幾支沒有圖（FR-047）
```bash
curl -s https://正式網址/api/catalog.js | sed 's/^window.OO_CATALOG = //; s/;$//' | node -e 'let s="";process.stdin.on("data",(d)=>s+=d).on("end",()=>{const c=JSON.parse(s);const n={own:0,frame:0,none:0};const ser=new Map(c.series.map((x)=>[x.id,x.name]));for(const v of c.videos){const k=!v.thumb?"none":v.thumb.startsWith("/frame/")?"frame":"own";n[k]++;if(k==="none")console.log("沒有縮圖：",(ser.get(v.series)||v.title||"未命名影片")+(v.episode!=null?" 第 "+v.season+" 季第 "+v.episode+" 集":""))}console.log("自己的縮圖",n.own,"支；第一幀",n.frame,"支；沒有",n.none,"支")})'
```
- 用途：上架後確認管理端有沒有把第一幀截完；之後放了新影片，看還有幾支沒有圖。
- 參數：不用。要看這台電腦的開發伺服器，把網址換成 `http://localhost:4175/api/catalog.js`。
- 解讀：「第一幀」是管理端在背景截的；「沒有」的會列出片名與集數，原因通常是：管理端還沒打開過、還在截（一次一支）、這支影片前四分鐘都是黑的、或瀏覽器解不了這種影片（例如還沒重新封裝的 Fate Zero 舊檔，FR-046）。
- 要補：管理員打開 `https://正式網址/admin.html`，開著等。截不出來的那幾支，管理端在同一台瀏覽器不會再試；檔案換掉之後（修改時間變了）才會再試。要強迫重試，在管理端頁面的瀏覽器主控台執行 `localStorage.removeItem('oo.frameTried')` 再重新整理。
- 要換掉某一支的第一幀：在影片旁邊放自己的縮圖（`影片檔名_Thumbnail.webp`），到管理端按「重新讀取 PikPak」，網站就改用自己的（自己的縮圖永遠優先）。
- 注意：只讀。截圖會用到 PikPak 的流量（每支幾 MB，只讀到找到畫面為止）。

## 看流量統計：多少人來、從哪裡來、看了什麼（母版-FR-006）
管理端的「流量」頁：`https://正式網址/admin.html#/stats`（這台電腦的開發伺服器是 `http://localhost:4175/admin.html#/stats`）。
要數字本身（例如貼到試算表）：在管理端頁面按右鍵「檢查」→「主控台」，貼上：
```js
const s = await (await fetch('/api/admin/stats?range=30')).json(); console.table(s.days.map((d, i) => ({ 日期: d, 瀏覽: s.kinds.view?.series[i].n || 0, 訪客: s.kinds.view?.series[i].u || 0, 播放: s.kinds.play?.series[i].n || 0, 觀看分鐘: Math.round((s.kinds.watch?.series[i].v || 0) / 60) })));
```
這台電腦的開發伺服器（沒有設管理員密碼時不用登入）也可以直接用指令：
```bash
curl -s 'http://localhost:4175/api/admin/stats?range=7' | node -e 'let s="";process.stdin.on("data",(d)=>s+=d).on("end",()=>{const r=JSON.parse(s);const k=r.kinds;console.log(r.from,"到",r.to,"（"+r.tz+"）");console.log("瀏覽",k.view?.total.n||0,"次；訪客",k.view?.total.u||0,"位；播放",k.play?.total.n||0,"次；觀看",Math.round((k.watch?.total.v||0)/60),"分鐘");for(const e of (k.view?.by.ref||[]))console.log("來源",e.key===""?"直接進站":e.key==="="?"站內換頁":e.key,e.n)})'
```
- 用途：看網站的流量。上架之後有人打開網站才會有數字。
- 參數：`range=today`（今天，每小時）、`7`、`30`、`90`（天，含今天）；或 `from=2026-11-01&to=2026-11-21`（最多 366 天）。
- 解讀：`kinds.view` 是瀏覽，`n` 次數、`u` 訪客（每天各算一次，好幾天是相加）；`kinds.play` 是播放；`kinds.watch` 的 `v` 是觀看秒數。`series` 是每天（今天是每小時）一筆，`prev` 是前一段（今天是「昨天的這個時候」）。`by` 是各種分法的前 20 名：`ref` 來源（空白＝直接進站、`=`＝站內換頁）、`dev` 裝置、`os` 系統、`br` 瀏覽器、`cc` 國家或地區、`page` 頁面、`item` 影片或直播的代號、`who` 訪客或會員。`imported` 是匯入的數字。
- 不算進去的：管理員自己的瀏覽、搜尋引擎與其他程式、會擋統計的外掛。所以數字比實際人數略少。
- 不能拿來做什麼：這是網站自己估的數字，不能直接當成廣告計費、對帳或分潤的依據（之後接廣告，以廣告聯播網的報表為準，可以匯入進來對照）。
- 注意：只讀（打開流量頁時，後台會順便把過完的日子彙整好，那是整理，不會改到任何數字）。

## 把外面的每天數字匯入流量統計（之後的廣告報表，母版-FR-006）
在管理端頁面的瀏覽器主控台貼上（把內容換成真的報表）：
```js
await (await fetch('/api/admin/stats/import', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ source: 'adnet', rows: [
  { day: '2026-12-01', kind: 'ad_impressions', dim: 'slot', key: 'home-top', n: 1200 },
  { day: '2026-12-01', kind: 'ad_revenue', v: 12.5 },
] }) })).json();
```
- 用途：把廣告聯播網等外面的報表（每天、每個版位的曝光、點擊、收入）放進流量統計，和網站自己量的一起看（流量頁的「其他數據」）。
- 參數：`source` 來源的名字（英文小寫、數字、`-`、`_`，最多 24 字）；`rows` 一次 1 到 500 列，每一列 `day` 日期、`kind` 什麼數字（英文小寫、數字、`_`）、`dim` 照什麼分（例如 `slot` 版位；不給＝整天的總數）、`key` 分到哪一個、`n` 件數、`v` 數值。加 `replace: true` 會先刪掉這個來源在這幾天的全部數字再放。
- 解讀：回傳 `{ source, rows, from, to }`。同一天、同一種、同一個分法與值再匯入一次會蓋掉，不會加起來。那一天沒給總數時，流量頁的總數是同一天第一種分法的各列相加。
- 刪掉匯入的：
  ```js
  await (await fetch('/api/admin/stats/import', { method: 'DELETE', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ source: 'adnet', from: '2026-12-01', to: '2026-12-31' }) })).json();
  ```
  不給 `from`、`to` 就是這個來源全部。網站自己量的數字刪不到。
- 注意：會寫入資料庫（只寫 `stat_daily` 裡這個來源的列）。要管理員登入。

## 檢查流量統計有沒有壞（改完 backend/stats.js、site/js/stats.js、管理端的流量頁之後跑，母版-FR-006）
```bash
node tests/stats-api.mjs
```
```bash
node tests/stats-worker.mjs
```
```bash
node tests/stats-ui.mjs
```
```bash
node meta-tests/risk/stats-rules.mjs
```
- 用途：第一個是後台（93 項）：把關、記了什麼、訪客代號每天換、一分鐘上限、彙整前後數字一樣、刪舊紀錄、時區、匯入、結構編號不和各版本撞號。第二個在 Cloudflare 的引擎裡跑（11 項）。第三個是畫面（32 項，約一分鐘）：網站真的送到後台、管理員自己不算、流量頁的數字與操作、過渡、手機寬度。第四個是「檢查的檢查」：12 條規則一條一條改壞，確認第一個都抓得到（約一分鐘）。
- 參數：不用。都用暫時的資料庫，不連 PikPak、不連 Cloudflare；畫面那個自己開伺服器（4195）。
- 解讀：最後一行是「全部通過」就沒問題。
- 注意：檢查用的瀏覽器會自稱「自動化瀏覽器」，網站在這種瀏覽器上不送統計；畫面檢查模擬一般訪客時，會換掉瀏覽器的自我介紹並關掉這個旗標（`tools/browser.mjs` 的 `ua`）。

## 看廣告版位現在的設定（母版-FR-007）
管理端的「廣告」頁：`https://正式網址/admin.html#/spots`（這台電腦的開發伺服器是 `http://localhost:4175/admin.html#/spots`）。每個版位一個框，最上面一行寫著現在的狀態。
要一次看四個版位的資料：在管理端頁面按右鍵「檢查」→「主控台」，貼上：
```js
const s = await (await fetch('/api/admin/state?keep')).json(); console.table(s.spots.map((x) => ({ 版位: x.label, 狀態: x.state, 開關: x.on, 圖: x.main, 手機圖: x.phone, 連結: x.href, 名稱: x.name, 標題: x.title, 開始: x.from, 結束: x.to })));
```
網站實際拿到的（只有正在顯示的那幾個）：
```bash
curl -s https://正式網址/api/catalog.js | node -e 'let s="";process.stdin.on("data",(d)=>s+=d).on("end",()=>{const c=JSON.parse(s.replace(/^window\.OO_CATALOG = /,"").replace(/;\s*$/,""));console.log(c.spots)})'
```
- 用途：確認哪一則廣告正在網站上、為什麼沒出現。
- 參數：不用。第一段要管理員登入；第二段誰都能看（網站本來就會給每個訪客這一份）。
- 解讀：`state` 是 `live`（正在顯示）、`off`（關著）、`nopic`（還沒有圖）、`later`（還沒到開始日期）、`ended`（過了結束日期）。日期照「流量」頁設定的時區算（預設台北）。`main`、`phone` 是 R2 儲存桶 `spots/` 底下的檔名，網址是 `/pic/檔名`。片庫清單的 `spots` 只有 `live` 的版位，裡面的 `item` 就是流量統計裡「哪一則」的代號。
- 不能拿來做什麼：這是「現在的設定」，不是曝光或點擊的數字；也看不出某一天某則廣告有沒有掛上去過（換圖、改期間都直接蓋掉，沒有留歷史）。
- 注意：只讀。

## 看廣告的曝光與點擊（母版-FR-007）
管理端「流量」頁最下面的「其他數據」：「廣告出現在畫面上」（`ad_view`）與「點了廣告」（`ad_click`），照版位分（首頁橫幅、首頁卡片、播放頁橫幅、播放頁卡片）。
要數字本身：在管理端頁面的主控台貼上：
```js
const s = await (await fetch('/api/admin/stats?range=30')).json(); const by = (k, d) => (s.kinds[k]?.by[d] || []); console.table(by('ad_view', 'slot').map((e) => ({ 版位: e.key, 曝光: e.n, 點擊: (by('ad_click', 'slot').find((c) => c.key === e.key) || {}).n || 0 })));
```
- 用途：看每個版位、每一則廣告被看見、被點了幾次。
- 參數：`range=today`、`7`、`30`、`90`，或 `from=…&to=…`（和「看流量統計」相同）。照「哪一則」分：把 `'slot'` 換成 `'item'`（代號就是上一段的 `item`；換一張圖就是新的一則）。
- 解讀：曝光照業界「看得見」的標準算：廣告露出一半以上（970×250 這種大尺寸露出三成）、連續 1 秒才算一次；同一頁同一則只算一次；分頁在背景時不算。點擊包含滑鼠中鍵開新分頁。管理員自己的瀏覽、搜尋引擎、會擋統計的外掛都不算。點擊率＝點擊 ÷ 曝光。
- 不能拿來做什麼：這是網站自己估的數字，不能直接拿來向廣告主收費、對帳或分潤；接了廣告聯播網之後以聯播網的報表為準（可以用「把外面的每天數字匯入流量統計」放進來對照）。
- 注意：只讀。

## 檢查廣告版位有沒有壞（改完 backend/spots.js、site/js/spots.js、首頁、播放頁或管理端「廣告」頁之後跑，母版-FR-007）
```bash
node tests/spots-api.mjs
```
```bash
node tests/spots-ui.mjs
```
```bash
node meta-tests/risk/spots-rules.mjs
```
- 用途：第一個是後台（71 項）：誰能改、欄位檢查、只收靜態圖片、圖片網址與快取、換圖刪舊圖、起訖日期與時區、片庫清單只帶正在顯示的、沒有 R2 時整個沒有。第二個是畫面（55 項，約一分鐘）：管理端「廣告」頁的放圖、連結、開關、期間、移除；網站上的位置、比例、標「廣告」、搜尋篩選時卡片不出現、手機的圖、曝光與點擊怎麼算、沒有廣告時什麼都不畫。第三個是「檢查的檢查」：後台 15 條、網站 9 條規則一條一條改壞，確認前兩個都抓得到（後台約一分鐘；網站一條一條跑，約十分鐘；只跑一半加 `--api` 或 `--ui`）。
- 參數：不用。都用暫時的資料庫與模擬的 R2，不連 PikPak、不連 Cloudflare；畫面那個自己開兩台伺服器（連接埠跟作業系統要沒人用的），加 `--shots` 會把畫面存到 `Docs/preview/`（或 `SHOTS_DIR` 指定的資料夾；母版不放截圖）。
- 解讀：最後一行是「0 項沒過」或「全部通過」就沒問題。
- 注意：廣告的連結在檢查裡一律用 `.invalid` 網域，點下去開的新分頁不會連到任何地方。

## 檢查 AniList 帶入有沒有壞（改完 AniList、片名或介紹的規則之後跑）
```bash
node tests/anilist-api.mjs
```
- 用途：53 項。管理端頁面的查詢程式（搜尋、片名太長時改用主要名稱、被拒絕／故障／連不上各自的說明）、後台對交來資料的檢查、帶入、片名與介紹與圖片的優先順序、自動標籤、翻譯失敗改用維基百科、解除連結。
- 參數：不用。AniList、Wikidata、維基百科、Workers AI 都是假的回應，不連網、不花 AI 額度；PikPak 用真的（只讀）。
- 解讀：最後一行是「全部通過」就沒問題。
- 注意：這個檢查**驗不到「正式站連不連得到外面的網站」**。2026-11-17 就是全部通過卻在正式站不能用（AniList 擋 Cloudflare Workers，FR-032）。上架後要實際帶入一次，再用下面的「查正式站後台的執行記錄」確認。

## 查正式站後台的執行記錄（功能在正式站出錯、這台電腦卻正常的時候）
先把查詢條件存成檔案（`from`、`to` 是時間，單位毫秒；`needle` 是要找的字，例如 `anilist`）：
```bash
node -e "const n=Date.now();require('fs').writeFileSync('/tmp/oo-logs.json',JSON.stringify({queryId:'adhoc',timeframe:{from:n-3600000,to:n},view:'events',limit:40,parameters:{datasets:[],filters:[],needle:{value:'anilist'}}}))"
```
```bash
cf o11y telemetry query --body @/tmp/oo-logs.json
```
- 用途：看正式站後台最近一小時裡，和某個字有關的每一次請求：網址、回應碼、花了幾毫秒，以及後台自己寫的記錄（帶入 AniList 時會寫一行 `[anilist] 帶入 代號：介紹來源…`，翻譯失敗會寫原因）。
- 參數：把 `anilist` 換成要找的字；`3600000` 是往回看一小時（毫秒），要看更久就加大。
- 解讀：每一筆的 `source.message` 是網址或記錄內容；`$workers.event.response.status` 是回應碼；`$workers.wallTimeMs` 是花的時間。回應碼 5 開頭又只花幾毫秒，通常是後台連外面的網站時在入口就被擋回來。
- 注意：只讀取，不會改任何東西。記錄裡看不到後台連出去那一步的回應碼，除非後台自己寫進記錄。
- 量管理端的速度（FR-037）：把要找的字換成 `api/admin`，看 `PATCH /api/admin/videos/…`（儲存一支影片、上下架）的 `$workers.wallTimeMs`。2026-11-17 修改前是 685 到 1279 毫秒（8 次，中位 810），其中運算（`$workers.cpuTimeMs`）只有 14 到 30 毫秒，其餘都在等資料庫。
  - 不能拿來下結論的情況：`POST …/anilist` 本來就要 8 到 10 秒（在等 AI 翻譯）；只花 0 到 5 毫秒的多半是沒登入被擋下的請求，不是真的那麼快。

## 從 AniList 帶入動畫的介紹資料（管理端）
這不是指令，是管理端的操作。
1. 管理端 → 影片 → 點那一集（或那支影片）→ 編輯面板的「AniList」→「從 AniList 帶入」。
2. 搜尋欄已經填好作品名稱。片名後面帶副標題時整串常常找不到，會自動只用空白前面的主要名稱再找一次，並在清單上方說明；還是找不到就改用日文原名或英文名再搜尋。
3. 點正確的那一部（看封面、年份、集數）。約 10 到 30 秒完成。
- 系列中的一集：帶入一次，同系列每一集都用同一份資料。單支影片：只有這一支。
- 帶入什麼：日文原名（沒有 logo 與 .nfo 時當片名）、AI 翻成日文的介紹、年份、中文標籤（放在「AniList」標籤分組）、封面與橫幅（排在自己的圖後面）。
- 不會蓋掉你自己填的：片名、介紹、年份有手動填的，就用手動的。**要顯示 AI 翻譯的介紹，那一集的「說明文案」要是空的。**
- 播放頁的 AI 介紹下面會寫「可能有錯誤，一切以官方公告為準」。翻譯失敗時改用日文維基百科，下面寫出處與授權。
- 「重新帶入」會重新翻譯一次（用一次 Workers AI，在每天的免費額度內）；「解除連結」把 AniList 的片名、介紹、標籤、圖片都拿掉。
- 查詢是你的瀏覽器直接向 AniList 與日文維基百科問的（後台從 Cloudflare 問會被 AniList 擋掉，FR-032）；查到的資料再交給後台翻譯、存檔。所以擋廣告工具或公司網路擋掉 `graphql.anilist.co` 時會查不到，畫面會寫「連不上 AniList」。
- 上架新版之後，已經開著的管理端頁面要重新整理一次；沒整理就帶入，會看到「管理端頁面是舊版，請重新整理頁面再試」。
- 翻譯偶爾會失敗（2026-11-17 本機 6 次裡 1 次，原因沒抓到）：這時介紹改用日文維基百科的開頭，畫面會寫「翻譯沒成功」，按「重新帶入」再試一次。
- 不能用的情況：AniList 一分鐘最多查 30 次，用完時等一分鐘再試；AniList 條款禁止大量蒐集資料，**不要寫程式整批帶入**，一次一部、由人點選。

## 影片旁邊要放的檔案（片名、logo、橫幅、每一集的縮圖）
這不是指令，是放檔案的規則。網站的片名與介紹只從 .nfo（或管理端、AniList）來，**不會用影片的檔名**。唯一的例外是季與集的數字：檔名裡寫了 `S01_E01` 就會被認出來（FR-038，規則在這一節最後）。

| 要放的東西 | 檔名 | 作用 |
|---|---|---|
| 影片自己的介紹 | 和影片同名的 `.nfo`（`第一集.mp4` → `第一集.nfo`） | 片名、季、集、集名、介紹、年份、影片編號（`<uniqueid type="oo">`，FR-049） |
| 整部作品的介紹 | `tvshow.nfo` | 作品名稱與介紹；資料夾裡的影片都算這部作品的各集 |
| logo | `logo.webp`（或檔名以 `logo` 結尾的圖片） | 主打區、卡片、播放頁上的片名 |
| 橫幅（主打大圖） | `banner.jpg`（或檔名以 `banner` 結尾的圖片）；建議 21:9 | 主打區的底圖；這一集沒有縮圖時，也是播放頁的封面 |
| 海報（可不放） | `poster.webp`（或檔名以 `poster` 結尾的圖片）；直式，建議 2:3，例如 1000×1500 | 首頁把整部作品收成一張卡片時的圖。沒放就用橫幅裁成直式、把 logo 疊在下方 |
| 每一集的縮圖（可不放） | 影片的完整檔名，後面加上 `_Thumbnail`，副檔名 `.webp`（`第一集.mp4` → `第一集_Thumbnail.webp`）；舊寫法 `-thumb.jpg` 也認得；建議 16:9 | 打開影片、還沒按播放時的封面；首頁卡片與「同系列各集」的小圖 |
| 字幕（可不放，FR-040） | 影片的完整檔名，副檔名換成 `.ass`（`第一集.mp4` → `第一集.ass`）；有好幾種語言時在中間加語言，例如 `第一集.tc.ass`、`第一集.ja.ass`；`.ssa` 也認得。上架之後再放也可以（後製字幕，母版-FR-008） | 播放頁的字幕，樣式照 .ass 原本的樣子。播放器右下角出現字幕按鈕，可以關掉或換語言。MKV 裡內建的字幕也會列出來，排在這些後面 |

每一集的縮圖怎麼放（以目前這一集為例）：
1. 圖片檔名＝影片檔名去掉 `.mp4`，加上 `_Thumbnail.webp`。影片名裡的全形「！」也要一模一樣，最保險的做法是複製影片的檔名再改。
2. 放進和影片同一個資料夾（PikPak 的 `video`）。
3. 放好之後，資料夾裡是這樣：
```text
video
├─ 作品名AE01_01.mp4
├─ 作品名AE01_01_Thumbnail.webp   ← 這一集的縮圖
├─ logo.webp
└─ banner.jpg
```
- 縮圖會完整顯示、不裁切。不是 16:9 的圖，上下或左右會留黑邊。
- 沒放縮圖的那一集：播放頁封面與卡片都用橫幅（卡片不會去讀影片本身，避免佔用連線）。
- 主打區一律用橫幅，不受縮圖影響。
- 放好之後可以用 `node tools/dav-list.mjs /video` 確認檔名。

單集的 .nfo 最少可以只寫這樣（存成 UTF-8）：
```xml
<?xml version="1.0" encoding="UTF-8"?>
<episodedetails>
  <showtitle>作品名稱</showtitle>
  <title>這一集的名字</title>
  <season>1</season>
  <episode>1</episode>
  <plot>這一集的介紹</plot>
  <uniqueid type="oo">OO-0001</uniqueid>
</episodedetails>
```
- 用途：讓網站顯示正確的片名、第幾季第幾集、介紹與影片編號（`uniqueid` 那一行可以不寫）。
- 不想手寫：管理端打開那支影片，填好、按儲存，再按「檔案」下面的「匯出 .nfo」（FR-049），下載的檔名已經和影片同名，直接放到影片旁邊。
- 解讀：放好之後要讓網站用上，有兩種做法（FR-039）：
  - 最快：到管理端按「重新讀取 PikPak」（或重新整理管理端頁面），再重新整理網站。
  - 不進管理端：等一分鐘後重新整理網站**兩次**。第一次後台先用舊的清單馬上回應，同時在背景重新讀 PikPak；第二次才是新的。（以前是第一次就等後台讀完，所以每個人開網站都可能等 1 到 2 秒。）
- 注意：
  - 圖片放在哪個資料夾，就套用到那個資料夾裡的每一支影片。有兩部以上的作品時，請一部作品一個資料夾。
  - 資料夾結構：一部作品一個資料夾，放在 `video` 底下。資料夾的名字不會顯示在網站上，自己看得懂就好。
    ```text
    video
    └─ 作品名A
       ├─ 作品名AE01_01.mp4
       ├─ 作品名AE01_01_Thumbnail.webp
       ├─ …（其他各集與縮圖）
       ├─ logo.webp
       ├─ banner.jpg
       └─ poster.webp   ← 直式海報（可不放）
    ```
  - 把已經上架的影片搬到別的資料夾：直接搬就好，**不要改檔名**。後台下一次重新讀 PikPak 之後（打開管理端或按「重新讀取 PikPak」最快；見上面「解讀」）會認出是同一支，上架狀態、分類、標籤、觀看進度都跟著走。改了檔名的話認不出來，要到管理端重新匯入。
  - 檔名開頭和某支影片相同的圖片，只套用到那一支。
  - 沒有 logo 也沒有 .nfo 的影片，片名會顯示「未命名影片」。

字幕怎麼放（FR-040）：
1. 字幕檔名＝影片檔名去掉 `.mp4`，加上 `.ass`。和縮圖一樣，最保險的做法是複製影片的檔名再改。
2. 放進和影片同一個資料夾。
3. 放好之後，資料夾裡是這樣（以作品名B 第 11 集為例）：
```text
video
└─ 作品名B
   ├─ 作品名B_S01_E11.mp4
   ├─ 作品名B_S01_E11.tc.ass   ← 繁體中文字幕
   ├─ 作品名B_S01_E11.ja.ass   ← 日文字幕（可不放）
   └─ …
```
- 語言寫在影片檔名和 `.ass` 中間，網站的字幕選單只顯示語言，**不會顯示字幕的檔名**：
  - 繁體中文：`tc`、`cht`、`zh-Hant`、`zh-TW`、`繁`、`繁體`
  - 簡體中文：`sc`、`chs`、`zh-Hans`、`zh-CN`、`简`、`简体`
  - 日文：`ja`、`jp`、`jpn`；英文：`en`、`eng`；中文（沒分繁簡）：`zh`
  - 雙語：`tc.ja`、`tcjp`、`繁日`、`简日双语` 這類寫法會顯示成「繁體中文＋日文」
  - 只有一個字幕、不寫語言（`第一集.ass`），或寫了認不出來的字（例如字幕組名字）：選單上叫「字幕」
- 有好幾個字幕時，繁體中文排第一，第一次來的人預設打開第一個。之後網站會記住每個人在這台瀏覽器上選的語言，或「關閉」。
- 文字編碼不用管：UTF-8、UTF-16、GBK（簡體字幕組常見）、Big5（繁體）都認得。
- .ass 指定的字型網站上沒有時，中日文一律用思源黑體，英文的 Arial 用相近的 Liberation Sans。.ass 裡面附了字型（`[Fonts]` 那一段）的，照它附的字型。
- 用途：讓會員看影片時有字幕；字型、外框、位置、特效、卡拉 OK 歌詞都照 .ass 原本的樣子。
- 解讀：放好之後要讓網站用上，和 .nfo 一樣（到管理端按「重新讀取 PikPak」最快，見上面）。打開那一集，按播放之後字幕會出現；播放器右下角有字幕按鈕。
- 注意：
  - 字幕只給登入的會員與管理員，訪客拿不到；影片下架時它的字幕也跟著拿不到。
  - **iPhone 進全螢幕時看不到字幕**（iPhone 全螢幕改用手機內建的播放器）。不進全螢幕、iPad、電腦、Android 手機都看得到。
  - 第一次看有字幕的影片，要多下載約 13 MB（字幕元件約 2.5 MB、字型約 11 MB），之後瀏覽器會記著。網路慢的時候，剛開始播的前幾秒可能還沒有字幕。
  - 放好之後可以用 `node tools/dav-list.mjs /video` 確認檔名。

後製字幕：影片已經上架之後再補、或換一份改過的字幕（母版-FR-008）：
- PikPak 的影片：照上面的規則把 .ass 放進影片旁邊（同名的就是換掉），到管理端按「重新讀取 PikPak」。管理端編輯面板的「字幕」一段會寫出這一支要用的確切檔名。
- R2 的影片（兩種都可以，不用自己改檔名）：
  - 一支：管理端「影片」→ 點那一支 →「字幕」一段 →「加入字幕檔」，選任何檔名的 .ass。會存成「影片檔名.語言.ass」放在影片旁邊（語言從原本的檔名認，例如 `[字幕組] 作品 - 01 [CHT].ass` → `.tc`）。
  - 好幾支：管理端「R2 檔案」→「加檔案」，只選 .ass（檔名要以影片的檔名開頭，例如 `作品_S01_E01.tc.ass`）。每一個自動放到檔名相同的影片旁邊；配不到的、PikPak 的影片會寫出來、不傳。
- 換了字幕之後，觀眾重新整理播放頁就看到新的（字幕的網址帶著版本，瀏覽器不會還用記著的舊字幕）。

MKV 裡內建的字幕（母版-FR-008；不用另外放檔案）：
- MKV 裡的文字字幕（ASS、SSA、SRT）與藍光的圖片字幕（PGS）都會列在播放頁的字幕選單，排在外掛的 .ass 後面。選單上寫「語言（字幕組）」，和外掛的同名時加「（內建）」。
- 要 MKV 的索引記著每一句字幕的位置（mkvmerge、ffmpeg 做的檔案都有）。沒有的話讀不出來：管理端「字幕」一段會說有幾條讀不出來，這時放一份同名的 .ass。
- 文字字幕第一次要先抽出來：管理端打開時會在背景請網站替還沒抽好的準備（不用這台電腦的流量，開著等它做完最好）。網站讀不到的 PikPak 影片，那一支的「字幕」一段會出現「用這台電腦準備」，按了才由這台電腦去 PikPak 讀（一集約 20 MB）。沒準備到的，觀眾第一次看時也會自動準備（畫面下方提示「字幕準備中」）。

影片檔名裡的季與集（FR-038）：
- 標準寫法是 `S01_E01`（S 後面是季、E 後面是集），放在檔名最後，例如 `作品名B_S01_E11.mp4`、`作品名 S01_E05.mp4`。中間的底線可以換成空白、點、減號，或直接相連（`S01E05`）。
- 舊寫法 `E01_07`（前面是季、後面是集）也認得，例如 `作品名AE01_07.mp4`。
- 用途：季與集不用再手動填。同一個資料夾裡檔名這樣寫的影片，會歸到同一個系列（見上面「管理端」那一節）。
- 解讀：管理端編輯面板的「季」「集」欄位是空的、裡面淡淡地寫著數字，就是從檔名（或 .nfo）認來的；自己填了數字就以填的為準。
- 注意：
  - 順序是「管理端手動填的 → .nfo → 檔名」。
  - `S01` 前面要不是英文字母或數字（空白、底線、日文、中文、標點都可以），才不會把片名裡剛好長得像的字認錯。
  - 一部作品一個資料夾，放在 `video` 底下。直接放在 `video` 最上層的影片，匯入時不會自動建立系列。
  - 同一個資料夾放了兩季：會當成同一個系列，只是季的數字不同。要分成兩個系列，請分兩個資料夾。

## 把 PikPak 的 WebDAV 帳密存進這台電腦（做一次就好，換帳密時再做）
```bash
sh tools/dav-login.sh
```
- 用途：把 PikPak 網路硬碟的 WebDAV 帳號密碼存進這台 Mac 的鑰匙圈，讓連線測試工具可以讀取。
- 參數：不用參數。執行後先輸入帳號，再輸入密碼兩次。
- 解讀：出現「已存進鑰匙圈」就是成功。輸入密碼時畫面不會出現任何字，這是正常的。
- 注意：
  - 帳密只存在鑰匙圈，不會寫進專案的任何檔案。**不要把密碼貼到和 Claude 的對話裡**，Claude 不能使用貼在對話裡的密碼。
  - 帳密在 PikPak 的「設定 > Access & Integrations > WebDAV」建立，在「Account & Security > Connected Apps」可以移除。
  - 再執行一次會蓋掉舊的。

## 測試 PikPak 的 WebDAV 連線（從這台電腦出發）
```bash
node tools/dav-check.mjs
```
- 用途：確認 PikPak 的 WebDAV 能不能登入、能不能拖進度、速度多快、有沒有可以直連的臨時網址。
- 參數：不加參數會自動在網路硬碟裡找一支影片來測。要指定影片就在後面加路徑，例如 `node tools/dav-check.mjs "/資料夾/檔名.mp4"`。
- 解讀：最後的「摘要」四行是結論。「拖進度：可以」代表觀眾能跳著看。「速度」的單位 Mbps 是每秒幾百萬位元，要高於影片本身的流量才不會卡：1080p 大約 8 到 20，4K 原始檔可能 50 以上。「直連」是備用選項。
- 注意：
  - 每跑一次大約用掉 32 MB 的 PikPak 流量。
  - 它只讀取，不會上傳、移動或刪除網路硬碟裡的東西；也不會印出檔名、帳號或密碼。
  - 這是**從這台電腦**出發的結果，不能代表從 Cloudflare 機房出發的結果。正式送片會從 Cloudflare 出發，那要另外測。
  - 鑰匙圈裡沒有帳密時，只會做不需要登入的檢查，並提示先執行上一個指令。

## 看 PikPak 裡有哪些檔案（確認放進去的 logo、橫幅、.nfo 後台看得到）
```bash
node tools/dav-list.mjs
```
- 用途：放好檔案之後，確認後台透過 WebDAV『遠端存取檔案的方式』看得到它們。網站讀到的就是這份清單。
- 參數：不加參數時列出最上層，以及每個資料夾的下一層。只看某個資料夾就在後面加名稱，例如 `node tools/dav-list.mjs /video`。
- 解讀：每行是「檔名　大小　最後修改時間」，資料夾前面有 `[資料夾]`。檔案出現在影片的同一個資料夾裡，後台下一次重新讀 PikPak 之後網站就會用上：到管理端按「重新讀取 PikPak」最快；不進管理端的話，等一分鐘後重新整理網站兩次（FR-039，原因見「影片旁邊要放的檔案」的「解讀」）。
- 注意：
  - 只讀，不會上傳、移動或刪除任何東西；不會印出帳號密碼。幾乎不用流量。
  - 這份清單會列出檔名，只在這台電腦的終端機裡看，不要貼到別的地方。
  - App 裡看得到、這裡看不到時：可能是上傳還沒完成，或放到了別的資料夾。

## 在瀏覽器裡試播 PikPak 的影片（本機串流轉送）
```bash
node tools/dav-serve.mjs
```
- 用途：從 PikPak 邊讀影片、邊送給這台電腦上的瀏覽器，實際播放、拖進度看看。這和之後正式後台要做的「串流轉送」是同一件事，只是跑在自己的電腦上。
- 參數：可在後面加連接埠，例如 `node tools/dav-serve.mjs 8090`。預設是 4174。執行後用瀏覽器開 `http://localhost:4174`。
- 解讀：終端機出現「本機串流測試」和找到幾支影片，就代表啟動成功。頁面下方可以切換要播哪一支。終端機會印出每一次讀取的範圍與結果，206 代表正常。按 Ctrl+C 停止。
- 注意：
  - 播放會用掉 PikPak 的流量額度。
  - 只有這台電腦連得到，別的裝置看不到。
  - 頁面與紀錄都不顯示檔名，只顯示副檔名與大小。
  - 這裡能播，只代表這個瀏覽器能播。Safari、Firefox、手機要另外確認。

## 從 Cloudflare 出發測試 PikPak 連線（會在 Cloudflare 新增一個測試用的服務）
先預演：
```bash
cd tests/pikpak-from-cloudflare && cf deploy --dry-run
```
確認後才放上去：
```bash
cd tests/pikpak-from-cloudflare && cf deploy
```
放上去之後，用同一支測試工具經由它來測（網址換成上一步印出來的測試網址，暗號在 `tests/pikpak-from-cloudflare/src/index.js` 的 `KEY`）：
```bash
DAV_URL=https://測試網址 DAV_HEADER="x-oo-test: 暗號" node tools/dav-check.mjs
```
- 用途：確認「從 Cloudflare 的機房出發」連不連得到 PikPak、能不能拖進度、速度如何。正式送片會走這條路。
- 參數：`DAV_URL` 是要連的網址；`DAV_HEADER` 是多帶的標頭；想少用一點流量可以再加 `DAV_SPEED_MB=8`。
- 解讀：摘要最後一行會寫出路線，例如「這台電腦 → Cloudflare 的某某機房 → PikPak」。其餘和本機測試相同。
- 注意：
  - `cf deploy` 會**在 Cloudflare 新增一個名為 `oo-video-dav-test` 的服務**。一定要先預演、看過結果再執行。
  - 它和這個版本的正式服務是分開的，不會動到正式網站。
  - 測完要把它從 Cloudflare 刪除：先 `cf workers delete oo-video-dav-test --dry-run` 預演，確認後執行 `cf workers delete oo-video-dav-test --force`。`--force` 只是略過「確定嗎」的再次詢問。2026-11-13 測完已經刪除，目前 Cloudflare 上沒有這個服務。
  - 測試用的小程式不保存帳密：帳密由測試工具每次從鑰匙圈讀出來帶過去。

## 查某個開源專案還有沒有人維護（決定套用現成元件之前）
```bash
gh api repos/videojs/video.js --jq '[.full_name, .stargazers_count, (.pushed_at|.[0:10]), (.license.spdx_id // "-"), (if .archived then "已封存" else "仍開放" end)] | @tsv'
```
- 用途：向 GitHub 查一個開源專案的星數、最後一次更新程式的日期、授權、是否已封存。`Docs/plan/完整影視站規劃.md` 裡各個現成元件的數字就是這樣查的。
- 參數：把 `videojs/video.js` 換成要查的專案，格式是「擁有者/專案名」。最新版本與日期要另外查：
  ```bash
  gh api repos/videojs/video.js/releases/latest --jq '[.tag_name, (.published_at|.[0:10])] | @tsv'
  ```
- 解讀：依序是專案名、星數、最後更新日、授權、狀態。最後更新日超過一年，或狀態是「已封存」，就不要採用。授權顯示 `NOASSERTION` 代表 GitHub 判斷不出來，要打開專案裡的 LICENSE 檔案看。
- 注意：星數高不代表還在維護。例如 Plyr 有近三萬星，但官方已公告停止開發。一定要再打開專案首頁看有沒有公告。這個指令需要這台電腦的 `gh` 已登入 GitHub。

## 重新輸出早期的靜態模擬圖
```bash
cd mockups && ./render.sh a-glass-dashboard.html "output/A版-毛玻璃儀表板.png" 1440 1700 2
```
- 用途：把 `mockups/` 裡的模擬稿輸出成圖片（參數依序是：頁面、輸出檔、寬、高、解析度倍率）。
