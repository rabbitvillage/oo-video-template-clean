// 把 hls.js（開源的直播播放元件）放進 site/vendor/hlsjs/。
// 直播頁在「瀏覽器內建播不了直播的格式」時才會載入它（見 site/js/live.js）；觀眾的瀏覽器不必連到第三方網站。
//
// 用法：node tools/vendor-hlsjs.mjs <解開後的 hls.js 資料夾>
//   先在暫存資料夾取得官方的預先建置檔，再把解開後的 package 資料夾交給這支程式：
//     mkdir -p /tmp/hlsjs && cd /tmp/hlsjs && npm pack hls.js@1.7.4 && tar -xzf hls.js-1.7.4.tgz
//     node tools/vendor-hlsjs.mjs /tmp/hlsjs/package
//
// 放進去的內容：官方建置好的 dist/hls.min.js（完整版）與授權條款 LICENSE，原封不動複製。
// 要用完整版、不能用精簡版（hls.light.min.js）：Cloudflare 的直播聲音是獨立的一軌，精簡版不支援。
// 只複製那個資料夾裡的檔案，不會執行它們。
import { copyFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';

const src = process.argv[2] ? resolve(process.argv[2]) : '';
const out = join(dirname(fileURLToPath(import.meta.url)), '..', 'site', 'vendor', 'hlsjs');

if (!src || !existsSync(join(src, 'package.json'))) {
  console.log('用法：node tools/vendor-hlsjs.mjs <解開後的 hls.js 資料夾>');
  console.log('取得方式見這個檔案最上面的說明，或 Docs/custom-queries/README.md 的「更新直播播放元件」。');
  process.exit(1);
}
const pkg = JSON.parse(readFileSync(join(src, 'package.json'), 'utf8'));
if (pkg.name !== 'hls.js') { console.log(`這個資料夾不是 hls.js（讀到的是 ${pkg.name}），已停止。`); process.exit(1); }
const missing = ['dist/hls.min.js', 'LICENSE'].filter((f) => !existsSync(join(src, f)));
if (missing.length) { console.log('資料夾裡找不到：' + missing.join('、') + '。這個版本的檔案配置可能改了，已停止。'); process.exit(1); }

mkdirSync(out, { recursive: true });
copyFileSync(join(src, 'dist/hls.min.js'), join(out, 'hls.min.js'));
copyFileSync(join(src, 'LICENSE'), join(out, 'LICENSE.txt'));
const data = readFileSync(join(out, 'hls.min.js'));
const kb = (n) => (n / 1024).toFixed(0) + ' KB';
console.log(`已放進 site/vendor/hlsjs/：hls.js ${pkg.version}（${pkg.license}）`);
console.log(`hls.min.js：${kb(data.length)}，傳給瀏覽器時壓縮後約 ${kb(gzipSync(data).length)}`);
console.log('指紋（sha256）：' + createHash('sha256').update(data).digest('hex'));
console.log('版本記在 site/js/live.js 的說明裡，換版本時記得一起改；改完跑 node tests/run.mjs。');
