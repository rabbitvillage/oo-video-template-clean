// 母版的規則檢查：母版只有架構，沒有影片、沒有資料、不指向任何正式站，AniList 關著（母版-FR-001）。
// 用法：node tests/template-rules.mjs            檢查這個專案
//       node tests/template-rules.mjs 資料夾      檢查別的資料夾（meta-tests/risk/template-rules.mjs 用）
// 只讀檔案，不連網路、不改任何東西。
// 注意：這是「母版」的規則。從母版開出來的版本（個人上架版、業主交付版）填了自己的設定，這支在那邊本來就不會過。
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(process.argv[2] || fileURLToPath(new URL('..', import.meta.url)));
let pass = 0, fail = 0;
const ok = (name, cond, got) => { cond ? pass++ : fail++; console.log(`${cond ? '✓' : '✗'} ${name}${cond ? '' : '　實際：' + JSON.stringify(got)}`); };
const read = (p) => readFileSync(join(root, p), 'utf8');

// 專案裡的檔案（不看套件、打包結果、這台電腦自己的資料）
const SKIP = new Set(['node_modules', '.git', '.local', '.cloudflare', '.wrangler', '.claude']);
const files = [];
(function walk(dir) {
  for (const name of readdirSync(dir)) {
    if (SKIP.has(name) || name === '.DS_Store') continue;
    const p = join(dir, name);
    const st = statSync(p, { throwIfNoEntry: false });
    if (!st) continue;   // 指到不存在的地方的連結
    if (st.isDirectory()) walk(p); else files.push(relative(root, p));
  }
})(root);

// 1. 這個版本的設定全部是空的
const inst = JSON.parse(read('instance.config.json'));
const filled = [];
(function scan(o, at) { for (const [k, v] of Object.entries(o)) { if (k.startsWith('_')) continue; const p = at ? at + '.' + k : k; if (v && typeof v === 'object') scan(v, p); else if (v) filled.push(p); } })(inst, '');
ok('instance.config.json 全部留空（母版不指向任何正式站）', filled.length === 0, filled);

// 2. 寫死在程式裡的正式站設定：網址、資料庫、儲存桶、Cloudflare 帳戶、直播網域都要從 instance.config.json 來
// 不看檢查（裡面有假的識別碼）與現成的元件（site/vendor/，別人的程式）
const code = files.filter((f) => /\.(js|mjs|ts|sh|swift|json)$/.test(f) && !/^(tests|meta-tests|site\/vendor)\//.test(f));
const hits = (re) => code.filter((f) => re.test(read(f)));
ok('cloudflare.config.ts 沒有寫死服務名稱、網域、資料庫、儲存桶',
  !/name:\s*"[^"]+"/.test(read('cloudflare.config.ts')) && !/domains:\s*\["/.test(read('cloudflare.config.ts')) && !/id:\s*"[0-9a-f-]{36}"/.test(read('cloudflare.config.ts')),
  read('cloudflare.config.ts').match(/name:\s*"[^"]+"|domains:\s*\["[^\]]*|id:\s*"[0-9a-f-]{36}"/g));
ok('程式裡沒有寫死的正式網址（const SITE = \'https://…\'）', hits(/const SITE = '(https?:)?\/\//).length === 0, hits(/const SITE = '(https?:)?\/\//));
ok('程式裡沒有寫死的 Cloudflare 帳戶編號（32 個十六進位字）', hits(/['"][0-9a-f]{32}['"]/).length === 0, hits(/['"][0-9a-f]{32}['"]/));
ok('程式裡沒有寫死的直播網域（customer-….cloudflarestream.com）', hits(/customer-[a-z0-9]{6,}\.cloudflarestream\.com/).length === 0, hits(/customer-[a-z0-9]{6,}\.cloudflarestream\.com/));
ok('直播網域是空的（母版不開直播，backend/stream-config.js）', /export default '';/.test(read('backend/stream-config.js')), read('backend/stream-config.js').split('\n').pop());
ok('上架時才寫入的帳密檔是空的（backend/pikpak-auth.js、backend/admin-auth.js）',
  ['backend/pikpak-auth.js', 'backend/admin-auth.js'].every((f) => /export default '';\s*$/.test(read(f))));
const keychain = hits(/['"]oo-video-(pikpak-webdav|admin|cf-stream)['"]/);
ok('鑰匙圈項目名稱不是寫死的（一律是「服務名稱-種類」）', keychain.length === 0, keychain);

// 3. AniList：程式碼還在，但關著
ok('AniList 的程式碼還在（backend/anilist.js、site/js/anilist-client.js）', files.includes('backend/anilist.js') && files.includes('site/js/anilist-client.js'));
ok('AniList 關著（backend/features.js 的 anilist: false）', /anilist:\s*false/.test(read('backend/features.js')), read('backend/features.js').match(/anilist:\s*\w+/));

// 4. 沒有影片、字幕、.nfo、本機資料庫；圖片只有示範用的那幾張
// .ts 不算：這裡的 .ts 是 TypeScript 設定檔（cloudflare.config.ts），不是影片分段
const media = files.filter((f) => /\.(mp4|m4v|mov|mkv|webm|m3u8|ass|ssa|nfo|sqlite|sqlite-wal|sqlite-shm)$/i.test(f));
ok('沒有影片、字幕、.nfo、資料庫檔', media.length === 0, media);
const images = files.filter((f) => /\.(png|jpe?g|webp|avif|gif)$/i.test(f));
const DEMO = ['site/media/v01.webp', 'site/media/v04.webp', 'site/media/v05.webp'];
ok('圖片只有示範資料的 3 張（site/media/v01、v04、v05）', images.every((f) => DEMO.includes(f)), images.filter((f) => !DEMO.includes(f)));

// 5. 文件從零開始：原本影視站的功能修訂紀錄不帶進來
const oldFr = files.filter((f) => /^Docs\/FR\/FR-\d{1,3}(?!\d)/.test(f));   // 原本影視站的紀錄是三位數編號（FR-001～FR-057）；公開版去敏紀錄 FR-YYYYMMDD-… 不算
ok('Docs/FR 裡沒有原本影視站的 FR-0xx（母版的紀錄是 母版-FR-*.md）', oldFr.length === 0, oldFr);
ok('沒有原本影視站的交接文件、預覽截圖、模擬稿', !files.some((f) => f === 'HANDOFF.md' || f.startsWith('Docs/preview/') || f.startsWith('mockups/')));

console.log(fail ? `母版規則：${fail} 項沒過（共 ${pass + fail} 項）` : `母版規則：全部通過（${pass} 項）`);
process.exit(fail ? 1 : 0);
