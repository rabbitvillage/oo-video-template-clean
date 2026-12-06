// 把一段動畫「每一格」實際輸出的畫面存成圖片，用來檢查動畫中途有沒有重影、脫節、被蓋住。
// 單張截圖看不出這些問題（截圖當下瀏覽器會重新算一次畫面，和真正播出來的不一樣）。
// 用法：node tools/cast.mjs <輸出檔名前綴> <觸發.js> [準備.js] [寬] [高] [錄多久毫秒]
//   觸發.js：做出要觀察的那個動作，例如 document.querySelector('#side-toggle').click();
//   準備.js：動作之前要先做的事，例如先捲到某個位置（可省略，填 - 代表沒有）
// 例：node tools/cast.mjs /tmp/side tests/motion/side-toggle.js
// 要先在另一個終端機執行 node tools/serve.mjs
import { readFileSync, writeFileSync } from 'node:fs';
import { open } from './browser.mjs';

const [prefix, fire, setup = '-', w = '1442', h = '820', dur = '600'] = process.argv.slice(2);
if (!prefix || !fire) { console.log('用法：node tools/cast.mjs <輸出檔名前綴> <觸發.js> [準備.js] [寬] [高] [錄多久毫秒]'); process.exit(1); }
const b = await open({ width: +w, height: +h });
try {
  if (setup !== '-') await b.run(readFileSync(setup, 'utf8'));
  await b.castStart();
  await b.sleep(250);
  await b.run(readFileSync(fire, 'utf8'));
  await b.sleep(+dur);
  const frames = await b.castStop();
  frames.forEach((f, i) => writeFileSync(`${prefix}-${String(i).padStart(2, '0')}.png`, Buffer.from(f.data, 'base64')));
  console.log(`共 ${frames.length} 格，存成 ${prefix}-00.png 起。各格距離第一格的毫秒數：`);
  console.log(frames.map((f) => Math.round((f.t - frames[0].t) * 1000)).join(' '));
  b.errors.forEach((e) => console.log('頁面錯誤：', e));
} finally { b.close(); }
