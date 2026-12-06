// 檢查「母版規則」這個檢查本身（母版-FR-001）：故意把母版弄壞一處，確認 tests/template-rules.mjs 真的會抓到。
// 用法：node meta-tests/risk/template-rules.mjs
// 做法：把專案（不含套件與 .git）複製到暫時的資料夾，每次只弄壞一處，在那份複本上跑規則檢查，應該要「沒通過」，
//       而且沒通過的要是預期的那一項。專案裡的檔案完全不動，不連網路。幾秒鐘跑完。
import { spawnSync } from 'node:child_process';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(fileURLToPath(new URL('../..', import.meta.url)));
const SKIP = new Set(['node_modules', '.git', '.local', '.cloudflare', '.wrangler']);

// rule：防的是什麼；make：怎麼弄壞（拿到複本的資料夾）；expect：應該沒通過的那一項（名字的一部分）
const edit = (dir, file, from, to) => { const p = join(dir, file); const s = readFileSync(p, 'utf8'); if (!s.includes(from)) throw new Error(`${file} 找不到要改的那一段：${from}`); writeFileSync(p, s.replace(from, to)); };
const RULES = [
  { rule: '母版的設定被填上某個正式站', expect: 'instance.config.json 全部留空',
    make: (d) => edit(d, 'instance.config.json', '"domain": ""', '"domain": "video.example.com"') },
  { rule: 'AniList 被打開', expect: 'AniList 關著',
    make: (d) => edit(d, 'backend/features.js', 'anilist: false', 'anilist: true') },
  { rule: 'AniList 的程式碼被刪掉（要保留、只是不啟用）', expect: 'AniList 的程式碼還在',
    make: (d) => rmSync(join(d, 'backend/anilist.js')) },
  { rule: '工具裡又寫死正式網址', expect: '寫死的正式網址',
    make: (d) => edit(d, 'tools/r2-upload.mjs', 'const SITE = SITE_URL;', "const SITE = 'https://video.example.com';") },
  { rule: '上架設定又寫死網域', expect: 'cloudflare.config.ts 沒有寫死',
    make: (d) => edit(d, 'cloudflare.config.ts', 'domains: [instance.domain]', 'domains: ["video.example.com"]') },
  { rule: '直播網域被填上', expect: '寫死的直播網域',
    make: (d) => edit(d, 'backend/stream-config.js', "export default '';", "export default 'customer-abcdef12.cloudflarestream.com';") },
  { rule: '鑰匙圈名稱又寫死', expect: '鑰匙圈項目名稱不是寫死的',
    make: (d) => edit(d, 'tools/dev.mjs', "keychainName('admin')", "'oo-video-admin'") },
  { rule: '放進了影片', expect: '沒有影片',
    make: (d) => writeFileSync(join(d, 'site/media/第一集.mp4'), '') },
  { rule: '放進了不是示範用的圖片', expect: '圖片只有示範資料',
    make: (d) => writeFileSync(join(d, 'site/media/海報.jpg'), '') },
  { rule: '帶進了原本影視站的功能修訂紀錄', expect: 'Docs/FR 裡沒有原本影視站的 FR-0xx',
    make: (d) => writeFileSync(join(d, 'Docs/FR/FR-041-R2的影片.md'), '# 舊的') },
];

const copy = () => {
  const dir = mkdtempSync(join(tmpdir(), 'oo-template-rules-'));
  cpSync(root, dir, { recursive: true, filter: (src) => !SKIP.has(src.split('/').pop()) });
  return dir;
};
const check = (dir) => spawnSync(process.execPath, [join(dir, 'tests/template-rules.mjs'), dir], { encoding: 'utf8' });

let pass = 0, fail = 0;
const ok = (name, cond, got) => { cond ? pass++ : fail++; console.log(`${cond ? '✓' : '✗'} ${name}${cond ? '' : '　實際：' + got}`); };

const base = copy();
const r0 = check(base);
ok('沒弄壞的複本：規則檢查全部通過（不然下面每一條都不算數）', r0.status === 0, r0.stdout.split('\n').filter((l) => l.startsWith('✗')).join(' ／ '));
rmSync(base, { recursive: true, force: true });

for (const { rule, make, expect } of RULES) {
  const dir = copy();
  try {
    make(dir);
    const r = check(dir);
    const failed = r.stdout.split('\n').filter((l) => l.startsWith('✗'));
    ok(`${rule} → 抓到「${expect}」`, r.status !== 0 && failed.some((l) => l.includes(expect)), failed.join(' ／ ') || '全部通過（沒抓到）');
  } catch (e) {
    ok(`${rule}（規則的寫法改了，找不到要弄壞的地方，請更新這份清單）`, false, e.message);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

console.log(fail ? `母版規則的檢查：${fail} 項沒過（共 ${pass + fail} 項）` : `母版規則的檢查：全部通過（${pass} 項）`);
process.exit(fail ? 1 : 0);
