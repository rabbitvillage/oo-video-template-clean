/*
 * 從 AniList 帶入動畫的介紹資料（2026-11-16，規劃見 Docs/plan/完整影視站規劃.md 5.4）
 * ------------------------------------------------------------
 * 後台不自己連 AniList，也不連維基百科（FR-032，2026-11-17）：
 *   正式網站的後台跑在 Cloudflare Workers 上，AniList 會擋掉從那裡來的請求。
 *   所以改由管理端頁面（管理員的瀏覽器）去查，見 site/js/anilist-client.js；查到的資料交到這裡。
 *
 * 這裡負責：檢查交來的資料 → 翻譯 → 整理成要存進資料庫的樣子。
 *
 *   collect({ media, wiki }, ai)
 *     media  AniList 的作品資料（瀏覽器查到的原樣）
 *     wiki   日文維基百科的介紹 { title, text, ref }，沒有就是 null
 *     整理出來的內容：
 *     片名        日文原名（沒有 logo 與 .nfo 時用）
 *     介紹        AniList 的英文介紹 → Workers AI 翻成日文。翻譯時一起交給模型的參考資料：
 *                 角色的日文原名，以及日文維基百科的介紹（學校名稱、職位等專有名詞照它的寫法）。
 *                 翻譯失敗時改用日文維基百科的介紹；兩個都沒有就不帶介紹。
 *     標籤        不加限制級與劇透標籤，只加相關度 60 以上的，名稱換成中文（backend/anilist-tags.js）
 *     圖片        直式封面與橫幅。網站上排在最後：自己放的圖 → AniList 的圖 → 不顯示
 *
 * 交來的資料雖然出自已登入的管理員，仍然當成外來資料檢查：長度有上限；圖片只收 AniList 自己的網址；
 * 作品頁與維基百科條目的連結由這裡依代號與條目名稱自己組，不採用交來的網址。
 */
import { tagZh } from './anilist-tags.js';

export const MODEL = '@cf/qwen/qwen3.8-27b';
const MIN_RANK = 60;
const fail = (message, status = 502) => Object.assign(new Error(message), { status });

const str = (x, max) => (typeof x === 'string' ? x.slice(0, max) : '');
const int = (x, lo, hi) => (Number.isInteger(x) && x >= lo && x <= hi ? x : null);
const img = (x) => (typeof x === 'string' && x.length <= 500 && /^https:\/\/[a-z0-9-]+\.anilist\.co\/[^\s"'<>\\]+$/i.test(x) ? x : null);

// 檢查並整理瀏覽器交來的 AniList 作品資料。不成樣子就擋下來
export function cleanMedia(raw) {
  const id = raw && typeof raw === 'object' ? raw.id : null;
  if (!Number.isInteger(id) || id <= 0) throw fail('AniList 的作品資料不完整，請重新搜尋再帶入。', 400);
  const t = raw.title && typeof raw.title === 'object' ? raw.title : {};
  const cover = raw.coverImage && typeof raw.coverImage === 'object' ? raw.coverImage : {};
  const tags = Array.isArray(raw.tags) ? raw.tags : [];
  const chars = raw.characters && Array.isArray(raw.characters.nodes) ? raw.characters.nodes : [];
  return {
    id,
    siteUrl: `https://anilist.co/anime/${id}`,
    format: str(raw.format, 20),
    episodes: int(raw.episodes, 1, 100000),
    seasonYear: int(raw.seasonYear, 1900, 2200),
    isAdult: raw.isAdult === true,
    title: { native: str(t.native, 300), romaji: str(t.romaji, 300), english: str(t.english, 300) },
    description: str(raw.description, 12000),
    cover: img(cover.extraLarge) || img(cover.large),
    banner: img(raw.bannerImage),
    tags: tags.slice(0, 300).filter((x) => x && typeof x.name === 'string' && x.name.trim())
      .map((x) => ({ name: x.name.trim().slice(0, 80), rank: Number(x.rank) || 0, isAdult: x.isAdult === true, isGeneralSpoiler: x.isGeneralSpoiler === true, isMediaSpoiler: x.isMediaSpoiler === true })),
    names: chars.slice(0, 50).map((c) => {
      const n = c && c.name && typeof c.name === 'object' ? c.name : {};
      const full = str(n.full, 120).trim(), native = str(n.native, 120).trim();
      return full && native ? `${full} = ${native}` : null;
    }).filter(Boolean),
  };
}

// 檢查並整理瀏覽器交來的日文維基百科介紹。沒有或不成樣子就當作沒有
export function cleanWiki(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const title = str(raw.title, 200).trim(), text = str(raw.text, 2000).trim();
  if (!title || !text) return null;
  return { title, url: 'https://ja.wikipedia.org/wiki/' + encodeURIComponent(title.replace(/ /g, '_')), text, ref: str(raw.ref, 6000).trim() || text };
}

export function makeAniList() {
  return {
    async collect(input, ai) {
      const m = cleanMedia(input && input.media);
      const wiki = cleanWiki(input && input.wiki);
      const english = cleanDescription(m.description);

      // 翻譯失敗不擋住帶入：寫進執行記錄（Cloudflare 後台看得到），介紹改用維基百科或留空
      let plot = null, plotFrom = null, model = null, why = '';
      if (!english) why = 'AniList 沒有英文介紹';
      else if (!ai) why = '後台沒有接上 Workers AI';
      else {
        try {
          plot = await translate(ai, { native: m.title.native, english, names: m.names, wiki: wiki && wiki.ref });
          if (plot) { plotFrom = 'ai'; model = MODEL; } else why = '模型回傳空白';
        } catch (e) { plot = null; why = '翻譯出錯：' + String((e && e.message) || e).slice(0, 300); }
      }
      if (!plot && wiki) { plot = wiki.text; plotFrom = 'wiki'; }
      const line = `[anilist] 帶入 ${m.id}：介紹來源 ${plotFrom || '沒有'}，維基百科 ${wiki ? '有' : '沒有'}` + (why ? `，沒用 AI 翻譯的原因：${why}` : '');
      if (why) console.warn(line); else console.log(line);

      return {
        id: m.id,
        url: m.siteUrl,
        native: m.title.native,
        romaji: m.title.romaji,
        english: m.title.english,
        year: m.seasonYear ? String(m.seasonYear) : null,
        episodes: m.episodes,
        format: m.format,
        adult: m.isAdult,
        cover: m.cover,
        banner: m.banner,
        plot,
        plotFrom,                                 // 'ai'：AI 翻譯；'wiki'：日文維基百科；null：沒有介紹
        plotEn: english || null,
        model,
        wiki: wiki ? { title: wiki.title, url: wiki.url } : null,
        tags: pickTags(m.tags),
        fetchedAt: new Date().toISOString(),
      };
    },
  };
}

// AniList 的英文介紹：去掉換行標記與 HTML，去掉最後的「(Source: …)」出處說明
export function cleanDescription(s) {
  if (!s) return '';
  return String(s)
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#039;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/\n*\s*[([]\s*(Source|Written by)[^)\]]*[)\]]\s*$/i, '')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

// 要加進網站的標籤：不要限制級、不要劇透、相關度 60 以上；名稱換成中文
export function pickTags(tags) {
  return (tags || [])
    .filter((t) => !t.isAdult && !t.isGeneralSpoiler && !t.isMediaSpoiler && (t.rank || 0) >= MIN_RANK)
    .sort((a, b) => b.rank - a.rank)
    .map((t) => ({ name: t.name, zh: tagZh(t.name), rank: t.rank }));
}

// 用 Workers AI 把英文介紹翻成日文。ai.run 和 Cloudflare 的 env.AI.run 用法相同（這台電腦由 tools/dev.mjs 代為呼叫）
export async function translate(ai, { native, english, names, wiki }) {
  const system = 'あなたはアニメ作品紹介の翻訳者です。英語のあらすじを、日本のアニメ公式サイトに載るような自然な日本語に翻訳してください。'
    + '人名は必ず人名対照表の日本語表記を使ってください。学校名・地名・役職などの固有名詞は、参考資料（日本語版ウィキペディア）に書かれている表記を使ってください。'
    + '参考資料にもない固有名詞はカタカナで書いてください。参考資料は表記を確認するためだけに使い、原文にない情報を足さないでください。訳文だけを出力してください。';
  const user = [
    `作品名：${native || ''}`,
    names.length ? `人名対照表：\n${names.join('\n')}` : '',
    wiki ? `参考資料（日本語版ウィキペディアの抜粋）：\n${wiki}` : '',
    `英語のあらすじ：\n${english}`,
  ].filter(Boolean).join('\n\n');
  const out = await ai.run(MODEL, {
    messages: [{ role: 'system', content: system }, { role: 'user', content: user }],
    chat_template_kwargs: { enable_thinking: false },
    temperature: 0.2,
    max_completion_tokens: 1500,
  });
  const r = out && (out.result || out);
  const text = (r && r.choices && r.choices[0] && r.choices[0].message && r.choices[0].message.content) || (r && r.response) || '';
  return String(text).replace(/<think>[\s\S]*?<\/think>/g, '').trim().slice(0, 4000) || null;
}
