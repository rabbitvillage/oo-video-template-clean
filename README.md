# OO Video — Template ("母版")

A self-hostable video-site **template** built on Cloudflare Workers. It contains the
complete architecture but **no videos, no data and no production endpoints**; real
deployments are created by filling in `instance.config.json` for a specific edition.

Features: home page with search/tags, player page (Video.js + hls.js), live streaming
page with chat (Durable Objects), member accounts, admin console, two media pipelines
(PikPak via WebDAV, and Cloudflare R2), unified subtitles (external `.ass` and MKV
embedded tracks rendered with JASSUB), invisible watermarking, first-frame thumbnails,
traffic statistics and ad slots. AniList metadata import is included but disabled by default.

## Architecture

| Path | What |
|------|------|
| `site/` | Static front-end: home, watch, live, admin (`admin.html`). Without a backend it shows fictional demo data from `site/js/catalog.js`. |
| `backend/` | Cloudflare Worker: catalog API, members, admin, PikPak/R2 media, subtitles, watermark, thumbnails, stats, live chat. D1 schema is created automatically (`backend/schema.js`). |
| `tools/` | Local tools: preview/dev servers, deploy, upload, watermark processing, keychain login helpers. |
| `apps/wm/` | Source of the macOS "OO Watermark" helper app (`sh tools/build-wm-app.sh`). |
| `tests/`, `meta-tests/` | Checks; `meta-tests/` are checks of the checks. |
| `Docs/` | Edition setup, plans, custom queries, feature-refinement (FR) records. |
| `instance.config.json` | Per-edition settings (service name, domain, D1, R2, account, app id). **Empty in the template**; packaging refuses to run until filled. |
| `cloudflare.config.ts` | Cloudflare deployment config for the `cf` CLI (reads `instance.config.json`). |

## Setup

Requirements: Node.js 22+ (developed on Node 26), macOS for the keychain-based helpers and the watermark app.

```bash
npm install                 # installs the cf / wrangler CLIs (dev only)
node tools/serve.mjs 4173   # static preview with demo data -> http://localhost:4173
```

To run against a real PikPak library locally: `sh tools/dav-login.sh` (stores WebDAV
credentials in the macOS keychain), `sh tools/admin-login.sh`, then `node tools/dev.mjs 4175`.

To create a deployable edition, fill in `instance.config.json` (see `Docs/版本設定.md`),
store secrets in the keychain, and use `sh tools/deploy.sh --dry-run` first.

## Configuration & environment variables

Secrets are **never** stored in files: credentials live in the macOS keychain and are
pushed to the Worker at deploy time. Per-edition IDs live in `instance.config.json`.
Optional environment overrides (mostly for local testing) are listed in `.env.example`:

| Name | Description |
|------|-------------|
| `OO_INSTANCE` | Path to an alternative instance config (tests use `tests/fixtures/instance.json`) |
| `OO_DB` | Local SQLite file used by the dev server (default `.local/oo-video.sqlite`) |
| `PIKPAK_ROOT` | PikPak folder to read (default `/Video`) |
| `MEDIA_MODE` | `relay` (default) or `redirect` |
| `DAV_URL` / `DAV_AUTH` / `DAV_HEADER` | Alternative WebDAV server / credentials / header (testing) |
| `ADMIN_PASSWORD` / `OO_ADMIN_PASSWORD` | Admin password override (testing / tools) |
| `OO_STREAM_API` / `OO_STREAM_TOKEN` | Cloudflare Stream API base / token for `tools/stream-inputs.mjs` |
| `CLOUDFLARE_ACCOUNT_ID` | Cloudflare account for tools that call the API |
| `NO_AI` / `NO_R2` / `STREAM_FAKE` | Disable Workers AI / R2 / use a fake Stream API in local runs |
| `CHROME` | Path to Chrome for the browser-driven UI tests |

## Tests

```bash
node tests/template-rules.mjs            # template stays clean
node meta-tests/risk/template-rules.mjs
OO_INSTANCE=tests/fixtures/instance.json node tests/admin-api.mjs   # API checks (need npm install)
```

UI tests (`tests/*-ui.mjs`) drive a local Chrome.

## Credits & license

Original author: **takahashiyosuke** (all commits of the original repository).
Released under the MIT License — see [LICENSE](LICENSE).
Bundled third-party code in `site/vendor/` keeps its own licenses (Video.js — Apache-2.0,
hls.js — Apache-2.0, JASSUB/libass — MIT/LGPL, Noto Sans CJK — SIL OFL 1.1); see the
`LICENSE*.txt` files in each folder.

---

## 繁體中文說明

### OO影視站　母版

這是影視站的**母版**：只有完整的架構，沒有任何影片與資料，也不指向任何正式站。之後的兩個發行版本都從這裡開出來：

1. **個人 APP 上架版**：使用者自己的版本，會上架。
2. **業主需求交付版**：依業主需求交付，**不上架**。

開發前先確認這次是哪一個版本（母版、個人上架版、業主交付版）。兩個版本都要的改動，先做在母版。

### 裡面有什麼

| 位置 | 是什麼 |
|---|---|
| `site/` | 網站：首頁、播放頁、直播頁、管理端（`admin.html`）。沒有後台時用 `site/js/catalog.js` 裡虛構的示範資料（18 支、只有片名與 3 張示意圖，沒有影片檔） |
| `backend/` | 後台程式（Cloudflare Workers）：片庫清單、會員、管理端、PikPak 與 R2 兩條影片來源、字幕、隱形水印、第一幀縮圖、直播與聊天室 |
| `tools/` | 這台電腦用的工具：本機預覽與開發伺服器、上架、上片、水印處理、鑰匙圈登入 |
| `apps/wm/` | 「OO 水印」應用程式的原始碼（`sh tools/build-wm-app.sh` 做出來） |
| `tests/`、`meta-tests/` | 檢查；`meta-tests/` 是「檢查的檢查」 |
| `Docs/` | 版本設定說明、規劃文件、常用指令、母版的功能修訂紀錄 |
| `instance.config.json` | **這個版本自己的設定**（服務名稱、網址、資料庫、儲存桶）。母版全部留空，說明見 `Docs/版本設定.md` |
| `backend/features.js` | 功能開關。AniList 的程式碼保留，母版不啟用 |

### 先讀

- `Docs/版本設定.md`：開一個版本要填什麼、沒填會怎樣。
- `Docs/custom-queries/README.md`：常用指令（從原本的影視站帶過來）。
- `Docs/plan/`：原本影視站的規劃與實測，架構的來龍去脈。
- `Docs/FR/`：母版的功能修訂紀錄（`母版-FR-001` 起）。程式註解裡的 FR-001 到 FR-049 是原本影視站的紀錄，在 `<原影視站資料夾>/Docs/FR/`。

### 確認母版還是乾淨的

```bash
node tests/template-rules.mjs
```

```bash
node meta-tests/risk/template-rules.mjs
```

### 授權與作者

原作者：takahashiyosuke。以 MIT 授權公開（見 `LICENSE`）；`site/vendor/` 內的第三方程式與字型維持各自的授權。
