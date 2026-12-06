#!/bin/sh
# 上架到 Cloudflare：把鑰匙圈裡的 PikPak 帳密（明碼）與管理端密碼（換算成雜湊值）帶進後台程式，再執行 cf deploy。
# ------------------------------------------------------------
# 用法：
#   sh tools/deploy.sh --dry-run   預演（不帶帳密、不會傳任何東西出去）
#   sh tools/deploy.sh             正式上架
#
# 帳密只在上架的這幾秒寫進 backend/pikpak-auth.js 與 backend/admin-auth.js，結束後自動換回空白，
# 再重新整理一次本機的打包結果，讓這台電腦上不留帳密。
# 管理端密碼用 sh tools/admin-login.sh 設定；沒設的話照樣上架，但管理端無法登入。
ROOT=$(cd "$(dirname "$0")/.." && pwd)
# 這個版本的設定（instance.config.json）。母版沒填，到這裡就停下來，不會上架
SERVICE=$(node "$ROOT/tools/instance.mjs" keychain pikpak-webdav) || exit 1   # 鑰匙圈裡的項目名稱，和 dav-login.sh 一致
ADMIN_SERVICE=$(node "$ROOT/tools/instance.mjs" keychain admin) || exit 1
FILE="$ROOT/backend/pikpak-auth.js"
ADMIN_FILE="$ROOT/backend/admin-auth.js"
blank() {
  printf '%s\n%s\n' "// 上架時由 tools/deploy.sh 暫時寫入 PikPak 帳密（明碼），上架完自動換回空白。空白時正式網站顯示示範資料。" "export default '';" > "$FILE"
  printf '%s\n%s\n' "// 上架時由 tools/deploy.sh 暫時寫入管理員密碼的雜湊值，上架完自動換回空白。空白時管理端無法登入。" "export default '';" > "$ADMIN_FILE"
}
cd "$ROOT" || exit 1

if [ "$1" = "--dry-run" ]; then
  blank
  exec cf deploy --dry-run
fi

ACCT=$(security find-generic-password -s "$SERVICE" 2>/dev/null | sed -n 's/.*"acct"<blob>="\(.*\)".*/\1/p')
PASS=$(security find-generic-password -s "$SERVICE" -w 2>/dev/null)
if [ -z "$ACCT" ] || [ -z "$PASS" ]; then
  echo '鑰匙圈裡還沒有帳密。請先執行：sh tools/dav-login.sh'
  exit 1
fi

# 管理端密碼：從鑰匙圈讀出來，換算成雜湊值（密碼經由管線交給 node，不會出現在指令或畫面上）
ADMIN_HASH=$(security find-generic-password -s "$ADMIN_SERVICE" -w 2>/dev/null | node --input-type=module -e "
  import { hashPassword } from '$ROOT/backend/auth.js';
  let s = ''; for await (const c of process.stdin) s += c; s = s.replace(/\r?\n$/, '');
  if (s) process.stdout.write(await hashPassword(s));" 2>/dev/null)
[ -z "$ADMIN_HASH" ] && echo '提醒：鑰匙圈裡還沒有管理端密碼（sh tools/admin-login.sh），這次上架後管理端無法登入。'

trap blank EXIT INT TERM
printf "export default 'Basic %s';\n" "$(printf '%s:%s' "$ACCT" "$PASS" | base64 | tr -d '\n')" > "$FILE"
printf "export default '%s';\n" "$ADMIN_HASH" > "$ADMIN_FILE"
cf deploy "$@"
STATUS=$?
blank
cf deploy --dry-run > /dev/null 2>&1   # 用空白的帳密重新打包一次，蓋掉本機打包結果裡的帳密
exit $STATUS
