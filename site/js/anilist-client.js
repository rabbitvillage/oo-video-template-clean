/*
 * 管理端：在瀏覽器裡直接查 AniList 與日文維基百科（FR-032，2026-11-17）
 * ------------------------------------------------------------
 * 為什麼在瀏覽器查、不在後台查：
 *   正式網站的後台跑在 Cloudflare Workers 上，AniList 會擋掉從那裡來的請求
 *   （2026-11-17 正式站實測：三次搜尋都在 3 到 5 毫秒內被擋回，同一時間從一般電腦問是好的）。
 *   瀏覽器直接問就沒事；AniList、Wikidata、維基百科都允許網頁跨站讀取。
 *
 * 這裡只負責「查」。查到的資料交給後台（POST /api/admin/videos/代號/anilist），由後台檢查、翻譯、存檔。
 * 只在管理員按下按鈕時查，一次一部作品（AniList 條款禁止大量蒐集資料）。
 *
 *   OO_ANILIST.search(q)      用作品名稱搜尋，回傳前 5 個候選與實際拿去找的字（管理員自己點選，不自動配對）
 *   OO_ANILIST.collect(id)    取得一部作品的資料與日文維基百科的介紹：{ media, wiki }
 *   OO_ANILIST.wikiParts(t)   把維基百科條目切成「開頭介紹」與「翻譯參考資料」
 *
 * 不帶任何帳號或網站資料出去：送給 AniList 的只有作品名稱或作品代號。
 */
(function (root) {
  const API = 'https://graphql.anilist.co';
  const WIKIDATA = 'https://www.wikidata.org/w/api.php?format=json&origin=*&';
  const JAWIKI = 'https://ja.wikipedia.org/w/api.php?format=json&origin=*&';
  const fail = (message, status) => Object.assign(new Error(message), { status });
  const note = (...a) => { try { root.console && root.console.warn('[AniList]', ...a); } catch { /* 沒有主控台 */ } };

  // 問 AniList。每一種失敗給不同的說明：連不上、次數用完、被拒絕、對方故障、找不到
  async function gql(query, variables) {
    let r;
    try {
      r = await root.fetch(API, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ query, variables }),
      });
    } catch (e) {
      note('連線失敗', String(e));
      throw fail('連不上 AniList。請檢查網路，或確認瀏覽器、擋廣告工具沒有擋掉 graphql.anilist.co。', 0);
    }
    let text = '';
    try { text = await r.text(); } catch { /* 沒有內容 */ }
    let d = null;
    try { d = JSON.parse(text); } catch { /* 不是 JSON（例如被擋下時的網頁） */ }
    const said = d && d.errors && d.errors[0] && d.errors[0].message ? String(d.errors[0].message).slice(0, 120) : '';
    if (r.ok && d && d.data && !d.errors) return d.data;
    note('回應', r.status, text.slice(0, 200));
    if (r.status === 429) throw fail('AniList 查詢次數暫時用完了，請一分鐘後再試。', 429);
    if (r.status === 404) throw fail('在 AniList 找不到這部作品。', 404);
    if (r.status === 403) throw fail('AniList 拒絕了這次查詢（403）' + (said ? '：' + said : '') + '。可能是目前的網路位址被 AniList 擋住，或 AniList 暫時關閉查詢。', 403);
    if (r.status >= 500) throw fail(`AniList 故障中（回應 ${r.status}），請稍後再試。`, r.status);
    throw fail(`AniList 回報錯誤（${r.status}）` + (said ? '：' + said : '') + '。', r.status || 502);
  }

  // 維基百科那邊查不到或出錯都不算失敗：回傳 null，翻譯時就沒有參考資料
  async function getJson(url) {
    try {
      const r = await root.fetch(url);
      if (!r.ok) { note('維基百科回應', r.status, url.slice(0, 80)); return null; }
      return await r.json();
    } catch (e) { note('維基百科連線失敗', String(e)); return null; }
  }

  /*
   * 日文維基百科條目的兩個部分：
   *   intro  開頭介紹（翻譯失敗時直接拿來當介紹）
   *   ref    交給翻譯模型參考的資料：開頭介紹，加上劇情、登場人物、作風等段落。
   *          學校名稱、職位這些專有名詞通常寫在這些段落裡，開頭介紹不一定有（2026-11-16 實測）
   */
  const REF_SECTIONS = /あらすじ|ストーリー|概要|設定|登場人物|キャラクター|作風/;
  function wikiParts(text) {
    const t = String(text || '');
    const heads = [...t.matchAll(/^(=+) *(.+?) *=+\s*$/gm)];
    const intro = (heads.length ? t.slice(0, heads[0].index) : t).trim().slice(0, 2000);
    const parts = [intro];
    for (let i = 0; i < heads.length; i++) {
      const level = heads[i][1].length, name = heads[i][2];
      if (level !== 2 || !REF_SECTIONS.test(name)) continue;
      let end = t.length;
      for (let j = i + 1; j < heads.length; j++) if (heads[j][1].length <= level) { end = heads[j].index; break; }
      parts.push(t.slice(heads[i].index, end).trim());
    }
    return { intro, ref: parts.filter(Boolean).join('\n\n').slice(0, 6000) };
  }

  // 日文維基百科的介紹：用 AniList 作品代號到 Wikidata 找對應條目；動畫本身沒有日文條目時，改找它的原作（P144）
  async function wikiJa(anilistId) {
    const s = await getJson(WIKIDATA + 'action=query&list=search&srsearch=' + encodeURIComponent('haswbstatement:P8729=' + anilistId));
    const qid = s && s.query && s.query.search && s.query.search[0] && s.query.search[0].title;
    if (!/^Q\d+$/.test(qid || '')) return null;
    const entity = async (id) => {
      const d = await getJson(WIKIDATA + 'action=wbgetentities&props=sitelinks%7Cclaims&sitefilter=jawiki&ids=' + id);
      return d && d.entities && d.entities[id];
    };
    const anime = await entity(qid);
    if (!anime) return null;
    let page = anime.sitelinks && anime.sitelinks.jawiki;
    if (!page) {
      const based = ((anime.claims && anime.claims.P144) || [])
        .map((c) => c.mainsnak && c.mainsnak.datavalue && c.mainsnak.datavalue.value && c.mainsnak.datavalue.value.id).find((x) => /^Q\d+$/.test(x || ''));
      const src = based && (await entity(based));
      page = src && src.sitelinks && src.sitelinks.jawiki;
    }
    if (!page || !page.title) return null;
    const d = await getJson(JAWIKI + 'action=query&prop=extracts&explaintext=1&exsectionformat=wiki&redirects=1&titles=' + encodeURIComponent(page.title));
    const p = d && d.query && Object.values(d.query.pages || {})[0];
    const { intro, ref } = wikiParts(p && p.extract ? p.extract : '');
    if (!intro) return null;
    return { title: p.title || page.title, text: intro, ref };
  }

  root.OO_ANILIST = {
    wikiParts,

    // 回傳 { results, used }：used 是實際拿去找的字
    async search(q) {
      const text = String(q || '').trim().slice(0, 100);
      if (!text) return { results: [], used: '' };
      const find = async (s) => {
        const d = await gql('query($s:String){Page(perPage:5){media(search:$s,type:ANIME){id siteUrl format episodes seasonYear isAdult title{native romaji english} coverImage{medium}}}}', { s });
        return ((d.Page && d.Page.media) || []).map((m) => ({
          id: m.id, url: m.siteUrl, native: (m.title && m.title.native) || '', romaji: (m.title && m.title.romaji) || '', english: (m.title && m.title.english) || '',
          year: m.seasonYear || null, episodes: m.episodes || null, format: m.format || '', adult: !!m.isAdult, cover: (m.coverImage && m.coverImage.medium) || null,
        }));
      };
      let results = await find(text), used = text;
      // 片名後面帶副標題時（中間有空白），AniList 用整串常常找不到（2026-11-17 實測「凶乱令嬢ニア・リストン 病弱令嬢に…」0 筆，
      // 只用「凶乱令嬢ニア・リストン」就找到）：整串找不到時，只用空白前面的主要名稱再找一次
      const head = text.split(/\s+/)[0];
      if (!results.length && head.length >= 2 && head !== text) {
        const again = await find(head);
        if (again.length) { results = again; used = head; }
      }
      return { results, used };
    },

    async collect(id) {
      const n = Number(id);
      if (!Number.isInteger(n) || n <= 0) throw fail('AniList 作品代號不對。', 400);
      const d = await gql(`query($id:Int){Media(id:$id,type:ANIME){id siteUrl format episodes seasonYear isAdult
        title{native romaji english} description(asHtml:false) coverImage{extraLarge large} bannerImage
        tags{name rank isAdult isGeneralSpoiler isMediaSpoiler}
        characters(sort:[ROLE,RELEVANCE],perPage:25){nodes{name{full native}}}}}`, { id: n });
      if (!d.Media) throw fail('在 AniList 找不到這部作品。', 404);
      return { media: d.Media, wiki: await wikiJa(d.Media.id) };
    },
  };
})(window);
