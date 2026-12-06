// Cloudflare Stream『Cloudflare 的直播服務』的「客戶子網域」：直播有沒有在播、觀看人數、畫面，都向這個網域問。
// 它不是密碼：每一個播放網址裡本來就有它。在 Cloudflare 後台「圖片 & Stream → 即時輸入」右邊的「客戶子網域」看得到。
// 每個版本填自己 Cloudflare 帳號的（「customer-」加上一串代碼，再接 .cloudflarestream.com）。
// 空字串 = 關掉直播功能（網站不顯示直播）。母版是空的。
export default '';
