#!/bin/sh
# 設定管理端的登入密碼，存進這台 Mac 的「鑰匙圈」（macOS 內建的密碼保管處）
# ------------------------------------------------------------
# 用法：sh tools/admin-login.sh
#
# 密碼只會存在鑰匙圈裡：不會寫進專案的任何檔案，輸入時也不會顯示在畫面上。
# 上架（sh tools/deploy.sh）時，會把密碼換算成「雜湊值」帶進後台，正式網站上不存密碼原文。
# 設好之後要重新上架一次，正式網站的管理端才會用新的密碼。換密碼就再執行一次。

ROOT=$(cd "$(dirname "$0")/.." && pwd)
SERVICE=$(node "$ROOT/tools/instance.mjs" keychain admin) || exit 1   # 鑰匙圈裡的項目名稱：「服務名稱-admin」（instance.config.json 的 name）

# 先清掉以前存過的
while security delete-generic-password -s "$SERVICE" >/dev/null 2>&1; do :; done

echo '請輸入管理端的密碼，會問兩次。輸入時畫面不會出現任何字，這是正常的。'
if security add-generic-password -s "$SERVICE" -a 'admin' -l 'OO影視站 管理端密碼' -w; then
  echo '已存進鑰匙圈。可以回到對話，告訴 Claude「管理端密碼設好了」。'
else
  echo '沒有存成功，請再執行一次。'
  exit 1
fi
