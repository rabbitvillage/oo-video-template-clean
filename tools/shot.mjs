// 截一張網站的圖。可以先執行一段「操作」（例如打開標籤面板）再截。
// 用法：node tools/shot.mjs <輸出.png> [寬] [高] [倍率] [操作.js]
// 要先在另一個終端機執行 node tools/serve.mjs
import { readFileSync } from 'node:fs';
import { open } from './browser.mjs';

const [out, w = '1442', h = '820', dpr = '2', script = ''] = process.argv.slice(2);
if (!out) { console.log('用法：node tools/shot.mjs <輸出.png> [寬] [高] [倍率] [操作.js]'); process.exit(1); }
const b = await open({ width: +w, height: +h, dpr: +dpr });
try {
  if (script) { const r = await b.run(readFileSync(script, 'utf8')); if (r !== undefined) console.log(JSON.stringify(r)); }
  await b.shot(out);
  console.log('已存成', out);
  b.errors.forEach((e) => console.log('頁面錯誤：', e));
} finally { b.close(); }
