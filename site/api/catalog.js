// 片庫資料的入口。
// 這個檔案是「沒有後台」時的版本：不提供任何資料，網站就會使用 js/catalog.js 裡的示範資料。
// 有後台時（本機的 tools/dev.mjs，或之後 Cloudflare 上的後台），同一個網址會改由後台回應，
// 內容是 PikPak 網路硬碟裡的真實影片清單。
window.OO_CATALOG = null;
