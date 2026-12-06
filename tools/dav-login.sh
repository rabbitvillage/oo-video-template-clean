#!/bin/sh
# 把 PikPak WebDAV 的帳號密碼存進這台 Mac 的「鑰匙圈」（macOS 內建的密碼保管處）
# ------------------------------------------------------------
# 用法：sh tools/dav-login.sh
#
# 帳號密碼只會存在鑰匙圈裡：不會寫進專案的任何檔案，輸入密碼時也不會顯示在畫面上。
# 之後 tools/dav-check.mjs 會從鑰匙圈讀取。換了新的帳密，再執行一次就會蓋掉舊的。

ROOT=$(cd "$(dirname "$0")/.." && pwd)
SERVICE=$(node "$ROOT/tools/instance.mjs" keychain pikpak-webdav) || exit 1   # 鑰匙圈裡的項目名稱：「服務名稱-pikpak-webdav」（instance.config.json 的 name）

printf 'PikPak WebDAV 帳號：'
read -r ACCT
if [ -z "$ACCT" ]; then
  echo '沒有輸入帳號，已取消。'
  exit 1
fi

# 先清掉以前存過的，換新帳密時才不會讀到舊的
while security delete-generic-password -s "$SERVICE" >/dev/null 2>&1; do :; done

echo '接著輸入密碼，會問兩次。輸入時畫面不會出現任何字，這是正常的。'
if security add-generic-password -s "$SERVICE" -a "$ACCT" -l 'OO影視站 PikPak WebDAV' -w; then
  echo '已存進鑰匙圈。可以回到對話，告訴 Claude「輸入好了」。'
else
  echo '沒有存成功，請再執行一次。'
  exit 1
fi
