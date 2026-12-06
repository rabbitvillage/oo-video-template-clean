// 把 Video.js 10（開源的網頁影片播放器）打包成一個檔案，放進 site/vendor/videojs/。
// 播放頁只載入這一個檔案，觀眾的瀏覽器不必連到第三方網站。
//
// 用法：node tools/vendor-videojs.mjs <解開後的 @videojs/cdn 資料夾>
//   先在暫存資料夾取得官方的預先建置檔，再把解開後的 package 資料夾交給這支程式：
//     mkdir -p /tmp/videojs && cd /tmp/videojs && npm pack @videojs/cdn@10.4.0 && tar -xzf videojs-cdn-10.4.0.tgz
//     node tools/vendor-videojs.mjs /tmp/videojs/package
//
// 打包進去的內容：預設外觀的影片播放器（官方的 video.js）＋繁體中文介面（官方的 locales/zh-TW.js）。
// 只讀取那個資料夾裡的檔案，不會執行它們。打包工具用的是專案裡已經裝好的 esbuild。
import { copyFileSync, existsSync, mkdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';

const ENTRIES = ['locales/zh-TW.js', 'video.js']; // 先登記繁體中文，再載入播放器（順序反過來會先閃一下英文）
const src = process.argv[2] ? resolve(process.argv[2]) : '';
const out = join(dirname(fileURLToPath(import.meta.url)), '..', 'site', 'vendor', 'videojs');

if (!src || !existsSync(join(src, 'package.json'))) {
  console.log('用法：node tools/vendor-videojs.mjs <解開後的 @videojs/cdn 資料夾>');
  console.log('取得方式見這個檔案最上面的說明，或 Docs/custom-queries/README.md 的「更新播放器版本」。');
  process.exit(1);
}
const pkg = JSON.parse(readFileSync(join(src, 'package.json'), 'utf8'));
if (pkg.name !== '@videojs/cdn') { console.log(`這個資料夾不是 @videojs/cdn（讀到的是 ${pkg.name}），已停止。`); process.exit(1); }
const missing = ENTRIES.filter((f) => !existsSync(join(src, f)));
if (missing.length) { console.log('資料夾裡找不到：' + missing.join('、') + '。這個版本的檔案配置可能改了，已停止。'); process.exit(1); }

let build;
try { ({ build } = await import('esbuild')); } catch (e) {
  console.log('找不到打包工具 esbuild。請先在專案資料夾執行 npm install。');
  process.exit(1);
}

mkdirSync(out, { recursive: true });
const file = join(out, 'player.js');
await build({
  stdin: { contents: ENTRIES.map((f) => `import './${f}';`).join('\n'), resolveDir: src, sourcefile: 'oo-player-entry.js' },
  outfile: file,
  bundle: true,
  format: 'esm',
  minify: true,
  legalComments: 'none',
  banner: { js: `/*! Video.js ${pkg.version}（@videojs/cdn）｜授權 ${pkg.license}，全文見同資料夾的 LICENSE.txt｜https://github.com/videojs/video.js\n    這個檔案由 tools/vendor-videojs.mjs 產生，請不要直接修改。 */` },
  logLevel: 'warning',
});
if (existsSync(join(src, 'LICENSE'))) copyFileSync(join(src, 'LICENSE'), join(out, 'LICENSE.txt'));

const raw = statSync(file).size, zipped = gzipSync(readFileSync(file)).length;
console.log(`已更新 site/vendor/videojs/player.js：Video.js ${pkg.version}`);
console.log(`檔案大小 ${Math.round(raw / 1024)} KB，傳輸時壓縮後約 ${Math.round(zipped / 1024)} KB。`);
console.log('接著請執行 node tests/run.mjs，確認播放頁的檢查全部通過。');
