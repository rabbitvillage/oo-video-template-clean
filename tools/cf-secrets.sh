#!/bin/sh
# 把鑰匙圈裡的 PikPak WebDAV 帳密，設定成 Cloudflare 上這個版本的服務的密鑰
# ------------------------------------------------------------
# 用法：sh tools/cf-secrets.sh
#
# 帳密從這台 Mac 的鑰匙圈直接交給 Cloudflare 的工具：不會顯示在畫面上，也不會寫進任何檔案。
# 要先做過兩件事：
#   1. sh tools/dav-login.sh        把帳密存進鑰匙圈
#   2. 後台程式已經上架（cf deploy）。這支指令是替「已經在 Cloudflare 上的服務」加上密鑰。
# 每設定一個密鑰，Cloudflare 會立刻讓它生效。換了新的帳密，再執行一次就會蓋掉舊的。

ROOT=$(cd "$(dirname "$0")/.." && pwd)
SERVICE=$(node "$ROOT/tools/instance.mjs" keychain pikpak-webdav) || exit 1   # 鑰匙圈裡的項目名稱，和 dav-login.sh 一致
WORKER=$(node "$ROOT/tools/instance.mjs" get name) || exit 1                 # Cloudflare 上的服務名稱（instance.config.json 的 name）
WRANGLER="$ROOT/node_modules/.bin/wrangler"

ACCT=$(security find-generic-password -s "$SERVICE" 2>/dev/null | sed -n 's/.*"acct"<blob>="\(.*\)".*/\1/p')
if [ -z "$ACCT" ]; then
  echo '鑰匙圈裡還沒有帳密。請先執行：sh tools/dav-login.sh'
  exit 1
fi
if [ ! -x "$WRANGLER" ]; then
  echo '找不到上架工具。請在專案資料夾執行一次：npm install'
  exit 1
fi

# 在暫存資料夾裡執行，避免工具誤讀專案裡的設定檔
cd "${TMPDIR:-/tmp}" || exit 1

echo '設定第 1 個密鑰（帳號）…'
printf '%s' "$ACCT" | "$WRANGLER" secret put PIKPAK_USER --name "$WORKER" || { echo '沒有設定成功。'; exit 1; }
echo '設定第 2 個密鑰（密碼）…'
security find-generic-password -s "$SERVICE" -w | tr -d '\n' | "$WRANGLER" secret put PIKPAK_PASS --name "$WORKER" || { echo '沒有設定成功。'; exit 1; }
echo '兩個密鑰都設定好了。可以回到對話，告訴 Claude「密鑰設好了」。'
