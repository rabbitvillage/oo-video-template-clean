// 建置設定：告訴工具「要上架的靜態檔案在哪個資料夾」。
// 這個檔案是 cf 工具替純靜態網站產生的格式（還在測試階段，日後格式可能會變）。
import { defineWranglerConfig } from "wrangler/experimental-config";

export default defineWranglerConfig({
  assetsDirectory: "site",
});
