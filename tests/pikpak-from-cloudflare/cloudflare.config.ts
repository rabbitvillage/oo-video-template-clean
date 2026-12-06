// 測試用的上架設定：確認 Cloudflare 的機房連不連得到 PikPak 的 WebDAV。
// 這不是正式網站。它是另一個獨立的小程式，測完就從 Cloudflare 刪除。
import { defineConfig } from "cf/config";

export default defineConfig({
  worker: {
    // Cloudflare 後台看到的名稱（和正式網站 oo-video 分開）
    name: "oo-video-dav-test",
    compatibilityDate: "2026-10-06",
    entrypoint: "./src/index.js",
    // 只用 Cloudflare 給的測試網址，不綁自己的網域
    workersDev: true,
    previewUrls: false,
    // 不留執行紀錄，避免把請求內容記下來
    observability: { enabled: false },
  },
});
