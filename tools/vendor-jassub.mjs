// 把 JASSUB（開源的 .ass 字幕繪製元件，libass 編譯成瀏覽器能跑的版本）與中日文字型放進 site/vendor/jassub/。
// 播放頁只在「這支影片有 .ass 字幕」時才載入它（見 site/js/subs.js）；觀眾的瀏覽器不必連到第三方網站。
//
// 用法：node tools/vendor-jassub.mjs <裝好 jassub 的資料夾> <字型.woff2> <字型的授權條款>
//   1. 在暫存資料夾裝好 jassub（連同它用到的小套件），不執行任何安裝腳本：
//        mkdir -p /tmp/jassub && cd /tmp/jassub && npm init -y && npm install --ignore-scripts jassub@2.5.38 wawoff2@2
//   2. 下載思源黑體繁中版（Noto Sans CJK TC，SIL OFL 授權，含繁中、簡中、日文的字），轉成 woff2（小三成）：
//        curl -L -o NotoSansCJKtc-Regular.otf https://github.com/notofonts/noto-cjk/raw/main/Sans/OTF/TraditionalChinese/NotoSansCJKtc-Regular.otf
//        curl -L -o LICENSE-font.txt https://github.com/notofonts/noto-cjk/raw/main/Sans/LICENSE
//        node -e "require('/tmp/jassub/node_modules/wawoff2').compress(require('fs').readFileSync('NotoSansCJKtc-Regular.otf')).then(b=>require('fs').writeFileSync('NotoSansCJKtc-Regular.woff2',b))"
//   3. node tools/vendor-jassub.mjs /tmp/jassub NotoSansCJKtc-Regular.woff2 LICENSE-font.txt
//
// 放進去的內容：
//   jassub.js       主程式（官方的 dist/jassub.js，連同它用到的小套件打包成一個檔案）
//   worker.js       在背景執行緒畫字幕的程式（官方的 dist/worker/worker.js，同樣打包成一個檔案）
//   jassub-worker*.js、*.wasm   libass 本體，官方建置好的檔案原封不動複製（modern 是新瀏覽器用的較快版本）
//   default.woff2   官方附的英文字型（Liberation Sans）
//   cjk.woff2       中日文字型：.ass 指定的字型網站上沒有時，一律用它
//   LICENSE.txt、LICENSE-font.txt   授權條款
// 只讀取那個資料夾裡的檔案，不會執行它們。打包工具用的是專案裡已經裝好的 esbuild。
import { copyFileSync, existsSync, mkdirSync, readFileSync, statSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const [dirArg, fontArg, fontLicArg] = process.argv.slice(2);
const out = join(dirname(fileURLToPath(import.meta.url)), '..', 'site', 'vendor', 'jassub');
const usage = () => {
  console.log('用法：node tools/vendor-jassub.mjs <裝好 jassub 的資料夾> <字型.woff2> <字型的授權條款>');
  console.log('取得方式見這個檔案最上面的說明，或 Docs/custom-queries/README.md 的「更新字幕元件」。');
  process.exit(1);
};
if (!dirArg || !fontArg || !fontLicArg) usage();
const base = resolve(dirArg);
const pkgDir = join(base, 'node_modules', 'jassub');
if (!existsSync(join(pkgDir, 'package.json'))) { console.log('那個資料夾裡找不到 node_modules/jassub。'); usage(); }
const pkg = JSON.parse(readFileSync(join(pkgDir, 'package.json'), 'utf8'));
if (pkg.name !== 'jassub') { console.log(`這不是 jassub（讀到的是 ${pkg.name}），已停止。`); process.exit(1); }
const COPY = ['wasm/jassub-worker.js', 'wasm/jassub-worker.wasm', 'wasm/jassub-worker-modern.js', 'wasm/jassub-worker-modern.wasm', 'default.woff2'];
const missing = ['jassub.js', 'worker/worker.js', ...COPY].filter((f) => !existsSync(join(pkgDir, 'dist', f)));
if (missing.length) { console.log('資料夾裡找不到：' + missing.join('、') + '。這個版本的檔案配置可能改了，已停止。'); process.exit(1); }
const font = readFileSync(resolve(fontArg));
if (font.subarray(0, 4).toString('latin1') !== 'wOF2') { console.log('字型檔不是 woff2，請先照說明轉檔。'); process.exit(1); }

let build;
try { ({ build } = await import('esbuild')); } catch (e) {
  console.log('找不到打包工具 esbuild。請先在專案資料夾執行 npm install。');
  process.exit(1);
}

mkdirSync(out, { recursive: true });
const banner = (what) => `/*! JASSUB ${pkg.version}（${what}）｜授權見同資料夾的 LICENSE.txt（libass 為 LGPL-2.1 以上）｜https://github.com/ThaUnknown/jassub\n    這個檔案由 tools/vendor-jassub.mjs 產生，請不要直接修改。 */`;
for (const [entry, file, what] of [['dist/jassub.js', 'jassub.js', '主程式'], ['dist/worker/worker.js', 'worker.js', '背景繪製']]) {
  await build({
    entryPoints: [join(pkgDir, entry)],
    outfile: join(out, file),
    bundle: true,
    format: 'esm',
    minify: true,
    legalComments: 'none',
    absWorkingDir: base,
    banner: { js: banner(what) },
    logLevel: 'warning',
  });
}
for (const f of COPY) copyFileSync(join(pkgDir, 'dist', f), join(out, f.replace(/^wasm\//, '')));
copyFileSync(join(pkgDir, 'LICENSE'), join(out, 'LICENSE.txt'));
copyFileSync(resolve(fontArg), join(out, 'cjk.woff2'));
copyFileSync(resolve(fontLicArg), join(out, 'LICENSE-font.txt'));

const mb = (f) => (statSync(join(out, f)).size / 1048576).toFixed(1) + ' MB';
console.log(`已放進 site/vendor/jassub/：JASSUB ${pkg.version}`);
for (const f of ['jassub.js', 'worker.js', 'jassub-worker.wasm', 'jassub-worker-modern.wasm', 'cjk.woff2']) console.log(`  ${f}：${mb(f)}`);
console.log('字型指紋（sha256）：' + createHash('sha256').update(font).digest('hex'));
console.log('版本記在 site/js/subs.js 的說明裡，換版本時記得一起改；改完跑 node tests/run.mjs。');
