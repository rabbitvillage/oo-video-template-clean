#!/bin/sh
# 把 Cloudflare Stream 的金鑰存進這台 Mac 的「鑰匙圈」（macOS 內建的密碼保管處）
# ------------------------------------------------------------
# 用法：sh tools/stream-login.sh
#
# 這把金鑰只給 tools/stream-inputs.mjs 用：在 Cloudflare 建立直播的即時輸入、列出現有的即時輸入。
# 金鑰只會存在鑰匙圈裡：不會寫進專案的任何檔案，不會上架到網站，貼上時也不會顯示在畫面上。
#
# 金鑰要自己在 Cloudflare 後台建立：https://dash.cloudflare.com/profile/api-tokens → Create Token（建立權杖）
# （2026-11-17 實際走過一次的畫面；畫面改版時以畫面為準）
#   Token name（名字）             隨便取，例如 服務名稱-stream-inputs
#   Policies（權限規則）           按 Start from scratch（從頭開始，旁邊標著 Custom），選單裡選 Start with an Account policy。
#                                  不要選「Read and write to Cloudflare Stream and Images」那個範本，它多給了圖片的權限
#   規則                           左邊 Include；右邊把 All accounts 改成放影視站的這一個帳戶
#   權限                           搜尋 Stream，在 Media 那一組的 Stream 那一列勾 Edit（編輯）。只勾這一項（「K2 Streams」是別的東西）
#   Token expiration（到期日）     選 90 days（九十天）之類的期限，到期後這把金鑰就自動失效
#   最後按 Continue to summary（看摘要）→ Create Token（建立）。金鑰只會顯示這一次
# 建好之後 Cloudflare 只會顯示一次，複製起來貼到這裡就好，不要貼到對話或任何檔案裡。
# 換新的金鑰，再執行一次就會蓋掉舊的。不用了就到同一個地方把它刪掉。

ROOT=$(cd "$(dirname "$0")/.." && pwd)
SERVICE=$(node "$ROOT/tools/instance.mjs" keychain cf-stream) || exit 1   # 鑰匙圈裡的項目名稱：「服務名稱-cf-stream」（instance.config.json 的 name）

# 先清掉以前存過的，換新金鑰時才不會讀到舊的
while security delete-generic-password -s "$SERVICE" >/dev/null 2>&1; do :; done

echo '請貼上 Cloudflare Stream 的金鑰，會問兩次。貼上時畫面不會出現任何字，這是正常的。'
if security add-generic-password -s "$SERVICE" -a 'stream' -l 'OO影視站 Cloudflare Stream 金鑰' -w; then
  echo '已存進鑰匙圈。可以回到對話，告訴 Claude「金鑰存好了」。'
else
  echo '沒有存成功，請再執行一次。'
  exit 1
fi
