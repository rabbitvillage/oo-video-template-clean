// 啟動一個「沒有視窗的瀏覽器」並連上它，給 shot.mjs、cast.mjs、previews.mjs、tests/run.mjs 共用。
// 這些工具只會讀取本機預覽網站，不會改動任何網站檔案。
import { spawn } from 'node:child_process';
import { readdirSync, existsSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

export const SITE_URL = process.env.SITE || 'http://localhost:4173/';

// 找瀏覽器：先看環境變數 CHROME，再找這台電腦上最新的「無畫面版 Chromium」
function findBrowser() {
  if (process.env.CHROME && existsSync(process.env.CHROME)) return process.env.CHROME;
  const cache = join(homedir(), 'Library/Caches/ms-playwright');
  if (existsSync(cache)) {
    const shells = readdirSync(cache).filter((d) => d.startsWith('chromium_headless_shell-'))
      .sort((a, b) => parseInt(b.split('-')[1], 10) - parseInt(a.split('-')[1], 10));
    for (const d of shells) {
      for (const sub of readdirSync(join(cache, d))) {
        const bin = join(cache, d, sub, 'chrome-headless-shell');
        if (existsSync(bin)) return bin;
      }
    }
  }
  throw new Error('找不到無畫面版瀏覽器。請用環境變數 CHROME 指定 chrome-headless-shell 執行檔的位置。');
}

// init：每次載入頁面時，搶在網頁自己的程式之前先執行的一段程式。
//       檢查用：例如先把瀏覽器設成「已經是會員」，或先放好一份片庫資料。沒給就什麼都不做。
// ua：換掉瀏覽器的自我介紹（User-Agent）。沒給就用原本的（裡面寫著 HeadlessChrome）。
//     流量統計（母版-FR-006）把無畫面瀏覽器當成程式、不計，檢查「一般訪客」時要換成一般手機或電腦的寫法。
//     啟動時就整個瀏覽器換掉：只換頁面的話，離開頁面那一刻送出的請求（sendBeacon）還是帶著原本的寫法
export async function open({ url = SITE_URL, width = 1442, height = 820, dpr = 1, wait = 900, init = '', ua = '' } = {}) {
  const port = 9300 + Math.floor(Math.random() * 500);
  const proc = spawn(findBrowser(), [`--remote-debugging-port=${port}`, '--hide-scrollbars', `--window-size=${width},${height}`, ...(ua ? [`--user-agent=${ua}`] : []), 'about:blank'], { stdio: 'ignore' });
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  let target;
  for (let i = 0; i < 40 && !target; i++) {
    try { target = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find((t) => t.type === 'page'); } catch (e) { /* 還沒啟動好 */ }
    if (!target) await sleep(150);
  }
  if (!target) { proc.kill('SIGKILL'); throw new Error('瀏覽器沒有啟動成功'); }

  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((r) => (ws.onopen = r));
  let id = 0;
  const pend = new Map(), frames = [], errors = [];
  const send = (method, params = {}) => new Promise((res, rej) => { const i = ++id; pend.set(i, { res, rej }); ws.send(JSON.stringify({ id: i, method, params })); });
  ws.onmessage = (m) => {
    const d = JSON.parse(m.data);
    if (d.id && pend.has(d.id)) { const p = pend.get(d.id); pend.delete(d.id); d.error ? p.rej(new Error(d.error.message)) : p.res(d.result); }
    if (d.method === 'Page.screencastFrame') { frames.push({ t: d.params.metadata.timestamp, data: d.params.data }); send('Page.screencastFrameAck', { sessionId: d.params.sessionId }).catch(() => {}); }
    if (d.method === 'Runtime.exceptionThrown') errors.push(d.params.exceptionDetails.exception?.description || d.params.exceptionDetails.text);
  };
  await send('Runtime.enable');
  await send('Page.enable');
  await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: dpr, mobile: false });
  if (ua) await send('Emulation.setUserAgentOverride', { userAgent: ua });
  if (init) await send('Page.addScriptToEvaluateOnNewDocument', { source: init });
  try { await send('Page.navigate', { url }); } catch (e) { proc.kill('SIGKILL'); throw new Error(`打不開 ${url}。請先在另一個終端機執行：node tools/serve.mjs`); }
  await sleep(wait);

  return {
    sleep,
    errors, // 頁面上發生的程式錯誤
    // 在頁面裡執行一段程式（裡面可以用 await），回傳它 return 的值
    async run(js) {
      const r = await send('Runtime.evaluate', { expression: `(async()=>{${js}\n})()`, awaitPromise: true, returnByValue: true, userGesture: true });
      if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
      return r.result.value;
    },
    // 用「真的滑鼠」在畫面座標點一下。和程式直接呼叫 click() 不同：
    // 動畫進行中，真的點擊會先落在瀏覽器的動畫圖層上，這才是使用者實際遇到的情況
    async click(x, y) {
      await send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 });
      await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 });
    },
    // 把「真的滑鼠」移到畫面座標（不點）。檢查「滑鼠移上去才出現」的東西用
    async move(x, y) { await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y }); },
    // 在畫面座標上滾「真的滾輪」（dx 左右、dy 上下，單位是像素）
    async wheel(x, y, dx, dy) { await send('Input.dispatchMouseEvent', { type: 'mouseWheel', x, y, deltaX: dx, deltaY: dy }); },
    // 「真的手指」：type 是 touchStart、touchMove、touchEnd
    async touch(type, x, y) { await send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }] }); },
    // 按一下「真的鍵盤」上的鍵（例如 ' '、'ArrowRight'）。和程式自己發出鍵盤事件不同：瀏覽器會照實際按鍵的流程處理
    async key(k) {
      const map = { ' ': ['Space', 32], ArrowRight: ['ArrowRight', 39], ArrowLeft: ['ArrowLeft', 37], Escape: ['Escape', 27], Enter: ['Enter', 13] };
      const [code, vk] = map[k] || [k, 0];
      const base = { key: k, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk };
      await send('Input.dispatchKeyEvent', { type: 'rawKeyDown', ...base });
      if (k === ' ') await send('Input.dispatchKeyEvent', { type: 'char', ...base, text: ' ' });
      await send('Input.dispatchKeyEvent', { type: 'keyUp', ...base });
    },
    // 替「選擇檔案」的欄位放進這台電腦上的檔案（也可以是一個資料夾，給「選資料夾」的欄位），等於使用者在選檔視窗裡選好按確定
    async files(selector, paths) {
      const { root } = await send('DOM.getDocument', {});
      const { nodeId } = await send('DOM.querySelector', { nodeId: root.nodeId, selector });
      if (!nodeId) throw new Error('找不到欄位：' + selector);
      await send('DOM.setFileInputFiles', { nodeId, files: paths });
    },
    // 把上傳的速度限制在每秒幾 KB（0 = 不限制）。檢查「上傳到一半」的畫面與取消時用，不然在這台電腦上一下就傳完了
    async slowUpload(kbPerSec) {
      await send('Network.enable');
      await send('Network.emulateNetworkConditions', { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: kbPerSec ? kbPerSec * 1024 : -1 });
    },
    // 截一張目前畫面的圖
    async shot(path) { const s = await send('Page.captureScreenshot', { format: 'png' }); writeFileSync(path, Buffer.from(s.data, 'base64')); },
    // 開始／停止「錄下每一格畫面」。錄到的是實際輸出到螢幕的畫面，動畫中途的瑕疵要用這個才看得到
    async castStart() { frames.length = 0; await send('Page.startScreencast', { format: 'png', everyNthFrame: 1 }); },
    async castStop() { await send('Page.stopScreencast'); return frames.slice(); },
    close() { try { ws.close(); } catch (e) { /* 已經關了 */ } proc.kill('SIGKILL'); },
  };
}
