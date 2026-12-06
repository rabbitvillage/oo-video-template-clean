/*
 * 測試用的小程式：把收到的 WebDAV 請求原封不動轉給 PikPak，再把回應邊收邊送回去。
 * ------------------------------------------------------------
 * 用途只有一個：確認「從 Cloudflare 的機房出發」連不連得到 PikPak、能不能拖進度、速度如何。
 * 正式的送片功能之後會另外寫在網站的後台裡，這支只是測試，測完就從 Cloudflare 刪除。
 *
 * 安全設計：
 *   - 只會連到 dav.pikpak.ai，以及它轉過去的 PikPak 官方下載主機。不能拿來連別的地方。
 *   - 請求必須帶測試暗號（下面的 KEY），否則一律回 404。
 *   - 這支程式自己不保存任何帳號密碼。帳密由測試工具每次帶進來，轉給 PikPak 後就沒了，不寫進任何紀錄。
 */
const KEY = 'f7bbe81d924d4e74818c7f45';   // 一次性的測試暗號，不是 PikPak 的帳密
const TARGET = 'https://dav.pikpak.ai';
const PIKPAK_HOST = /(^|\.)(mypikpak\.net|mypikpak\.com|pikpak\.ai)$/;

// 只轉送這些標頭給 PikPak
const FORWARD = ['authorization', 'depth', 'range', 'content-type'];
// 只把這些標頭送回給呼叫的人
const RETURN = ['content-type', 'content-length', 'content-range', 'accept-ranges', 'dav', 'www-authenticate', 'last-modified', 'etag'];

export default {
  async fetch(request) {
    if (request.headers.get('x-oo-test') !== KEY) return new Response('not found', { status: 404 });

    const url = new URL(request.url);

    // 診斷一：只回報 PikPak 給的臨時網址，不轉送內容。
    // 用來確認「由 Cloudflare 要到的臨時網址，拿到別的地方（觀眾的電腦）能不能用」。
    if (url.pathname.startsWith('/__link/')) {
      const r = await fetch(TARGET + url.pathname.slice(7), {
        headers: { authorization: request.headers.get('authorization') || '', range: 'bytes=0-0' },
        redirect: 'manual',
      });
      await r.body?.cancel();
      const loc = r.headers.get('location');
      const next = loc ? new URL(loc, TARGET) : null;
      return Response.json({ status: r.status, link: next && PIKPAK_HOST.test(next.hostname) ? next.href : null, colo: request.cf?.colo || 'local' });
    }

    // 診斷二：由這支程式自己從 PikPak 讀一段影片，只回報花了多久、中間最久停頓多久，不把內容送回去。
    // 用來分辨「卡住」是發生在 Cloudflare 到 PikPak 這一段，還是 Cloudflare 到使用者這一段。
    if (url.pathname.startsWith('/__pull/')) {
      const want = Math.min(Number(url.searchParams.get('mb')) || 8, 64) * 1024 * 1024;
      const t0 = Date.now();
      let r = await fetch(TARGET + url.pathname.slice(7), {
        headers: { authorization: request.headers.get('authorization') || '', range: `bytes=0-${want - 1}` },
        redirect: 'manual',
      });
      const loc = r.headers.get('location');
      if (r.status >= 300 && r.status < 400 && loc) {
        const next = new URL(loc, TARGET);
        if (!PIKPAK_HOST.test(next.hostname)) return new Response('unexpected redirect host', { status: 502 });
        await r.body?.cancel();
        r = await fetch(next, { headers: { range: `bytes=0-${want - 1}` }, redirect: 'manual' });
      }
      const first = Date.now() - t0;
      let got = 0, gap = 0, last = Date.now(), cut = '';
      const limit = Date.now() + 25000;   // 最多等 25 秒，免得這次請求被 Cloudflare 中止而拿不到報告
      const reader = r.body.getReader();
      try {
        for (;;) {
          const left = limit - Date.now();
          if (left <= 0) { cut = 'timeout'; break; }
          const step = await Promise.race([reader.read(), new Promise((ok) => setTimeout(() => ok(null), left))]);
          if (step === null) { cut = 'timeout'; break; }
          if (step.done) break;
          const now = Date.now();
          gap = Math.max(gap, now - last);
          last = now;
          got += step.value.length;
        }
      } catch (e) {
        cut = 'error';
      }
      reader.cancel().catch(() => {});
      return Response.json({ status: r.status, want, got, firstMs: first, totalMs: Date.now() - t0, longestGapMs: gap, cut, colo: request.cf?.colo || 'local' });
    }

    const headers = new Headers();
    for (const h of FORWARD) {
      const v = request.headers.get(h);
      if (v) headers.set(h, v);
    }
    const hasBody = !['GET', 'HEAD', 'OPTIONS'].includes(request.method);
    const t0 = Date.now();
    let res = await fetch(TARGET + url.pathname + url.search, {
      method: request.method,
      headers,
      body: hasBody ? await request.arrayBuffer() : undefined,
      redirect: 'manual',
    });

    // PikPak 給檔案時會轉到另一個臨時網址。自己跟過去，而且不把帳密帶到那個網址。
    let via = 'dav';
    for (let hop = 0; hop < 3 && res.status >= 300 && res.status < 400 && res.headers.get('location'); hop++) {
      const next = new URL(res.headers.get('location'), TARGET);
      if (!PIKPAK_HOST.test(next.hostname)) {
        return new Response('unexpected redirect host: ' + next.hostname, { status: 502 });
      }
      const h2 = new Headers();
      const range = request.headers.get('range');
      if (range) h2.set('range', range);
      res = await fetch(next, { method: request.method === 'HEAD' ? 'HEAD' : 'GET', headers: h2, redirect: 'manual' });
      via = next.hostname.replace(/^[^.]+/, '*');   // 只回報網域，不回報整個臨時網址
    }

    const out = new Headers();
    for (const h of RETURN) {
      const v = res.headers.get(h);
      if (v) out.set(h, v);
    }
    out.set('cache-control', 'no-store');
    out.set('x-oo-colo', request.cf?.colo || 'local');   // 這次請求由 Cloudflare 的哪個機房處理
    out.set('x-oo-wait-ms', String(Date.now() - t0));    // 向 PikPak 要到回應花了多久
    out.set('x-oo-via', via);                            // 內容是從哪個網域拿到的
    return new Response(res.body, { status: res.status, headers: out });
  },
};
