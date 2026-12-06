/*
 * 資料存取：管理端的設定都經過這裡讀寫資料庫
 * ------------------------------------------------------------
 * db 是 Cloudflare D1（正式網站）或 backend/sqlite-d1.js（這台電腦），用法相同。
 * 這裡只管「存什麼、怎麼存」，不管畫面，也不管 PikPak。
 *
 * 文字欄位的約定：NULL = 沿用影片旁邊的 .nfo；空字串 = 刻意留白；其他 = 手動填的內容。
 */
import { migrate } from './schema.js';

export const STATUSES = ['draft', 'published', 'unpublished'];   // 草稿、已上架、已下架
export const FORMS = ['single', 'episode'];                       // 單支影片、系列中的一集
export const SLOTS = ['featured', 'pinned'];                      // 首頁主打、置頂
export const MEMBER_STATUSES = ['active', 'pending', 'disabled'];  // 可以登入、等核准、停用
export const REGISTRATION = ['open', 'approval', 'invite', 'closed']; // 開放註冊、註冊後要核准、要邀請碼、暫停註冊

// 管理端送來的欄位名稱 → 資料庫的欄位
const TEXT = { title: ['title', 120], epTitle: ['ep_title', 120], plot: ['plot', 4000], year: ['year', 20], code: ['code', 40] };
const INT = { season: 'season', episode: 'episode' };

const text = (v, max) => (v === null || v === undefined ? null : String(v).trim().slice(0, max));
const int = (v) => (v === null || v === undefined || v === '' ? null : Number.isInteger(Number(v)) && Number(v) >= 0 && Number(v) < 100000 ? Number(v) : undefined);
const hex = () => [...crypto.getRandomValues(new Uint8Array(5))].map((b) => b.toString(16).padStart(2, '0')).join('');
const fail = (message, status = 400) => Object.assign(new Error(message), { status });

// 幾個「列出全部」的查詢。單獨用（listMembers 等）和併進 snapshot 的那一趟，是同一句
const SQL = {
  lives: 'SELECT * FROM lives ORDER BY created_at',
  members: 'SELECT id, email, name, status, role, invite, created_at, last_login_at FROM members ORDER BY created_at DESC',
  liveInputs: 'SELECT i.input_id, i.name, i.created_at, l.member_id FROM live_inputs i LEFT JOIN lives l ON l.input_id = i.input_id ORDER BY i.name, i.input_id',
  invites: 'SELECT * FROM invites ORDER BY created_at DESC',
  stats: 'SELECT video_id, COUNT(*) AS viewers, SUM(done) AS finished, MAX(updated_at) AS last FROM progress GROUP BY video_id',
};
const statsOf = (rows) => { const out = {}; for (const r of rows) out[r.video_id] = { viewers: r.viewers, finished: r.finished || 0, last: r.last }; return out; };

export function makeStore(db) {
  let ready = null;
  const init = () => (ready ||= migrate(db).catch((e) => { ready = null; throw e; }));
  const now = () => new Date().toISOString();
  const q = (sql, ...a) => db.prepare(sql).bind(...a);
  const all = async (sql, ...a) => (await q(sql, ...a).all()).results || [];
  const one = (sql, ...a) => q(sql, ...a).first();
  const run = async (sql, ...a) => { await init(); return q(sql, ...a).run(); };
  const batch = async (list) => { await init(); if (list.length) await db.batch(list); };

  async function exists(table, id) {
    await init();
    return !!(await one(`SELECT 1 AS x FROM ${table} WHERE id = ?`, id));
  }
  // 整個系列共用的分類與標籤（FR-038）：有給哪一項就存哪一項
  const sharedStatements = ({ seriesId, categoryId, tags }) => {
    const list = [];
    if (categoryId !== undefined) list.push(q('UPDATE series SET category_id = ? WHERE id = ?', categoryId || null, seriesId));
    if (Array.isArray(tags)) {
      list.push(q('DELETE FROM series_tags WHERE series_id = ?', seriesId));
      for (const tag of new Set(tags.map(String))) list.push(q('INSERT OR IGNORE INTO series_tags (series_id, tag_id) SELECT ?, id FROM tags WHERE id = ?', seriesId, tag));
    }
    return list;
  };

  return {
    init,

    // 一次讀出全部設定（管理端畫面、網站片庫清單都用它）。
    // 全部的查詢合成一趟送給資料庫（batch）：正式站每一趟大約要 70 毫秒，分開送就是十幾趟排隊（FR-037）。
    // admin：管理端還要會員、直播、即時輸入、邀請碼、觀看統計，也併在同一趟
    // scanAt：呼叫的人手上那份 PikPak 掃描結果的時間（沒有就不給）。有給的話，同一趟順便看資料庫裡共用的那一份（FR-039）：
    //         回傳的 scan 是 { at 資料庫那一份的時間, raw 內容 }；時間和手上的一樣時 raw 是 null，不用把整份再搬一次
    async snapshot({ admin = false, scanAt = null } = {}) {
      await init();
      const want = {
        videos: 'SELECT * FROM videos',
        categories: 'SELECT * FROM categories ORDER BY sort, name',
        series: 'SELECT * FROM series ORDER BY sort, name',
        groups: 'SELECT * FROM tag_groups ORDER BY sort, name',
        tags: 'SELECT * FROM tags ORDER BY sort, name',
        links: 'SELECT * FROM video_tags',
        seriesLinks: 'SELECT * FROM series_tags',
        places: 'SELECT * FROM placements ORDER BY slot, sort',
        settings: 'SELECT * FROM settings',
        // 播放熱度（FR-044）：每支影片有幾位會員看過（觀看進度裡有紀錄就算）。網站的推薦影片照這個排
        heat: 'SELECT video_id, COUNT(*) AS viewers FROM progress GROUP BY video_id',
        // MKV 內建的字幕抽好了哪幾支（母版-FR-008，見 backend/mkvsubs.js）：{ 影片代號: 大小-修改時間 }。片庫清單照這個標 ready
        subsReady: "SELECT value FROM meta WHERE key = 'subs_ready'",
      };
      if (admin) Object.assign(want, { lives: SQL.lives, members: SQL.members, liveInputs: SQL.liveInputs, invites: SQL.invites, stats: SQL.stats });
      const names = Object.keys(want);
      const list = names.map((n) => db.prepare(want[n]));
      if (scanAt !== null) {
        list.push(q("SELECT value FROM meta WHERE key = 'scan_at'"), q("SELECT value FROM meta WHERE key = 'scan' AND ? <> COALESCE((SELECT value FROM meta WHERE key = 'scan_at'), '')", String(scanAt)));
      }
      const res = (await db.batch(list)).map((r) => r.results || []);
      const got = {};
      names.forEach((n, i) => { got[n] = res[i]; });
      const { videos, categories, series, groups, tags, links, seriesLinks, places, settings } = got;
      const group = (rows, key) => { const m = new Map(); for (const l of rows) { if (!m.has(l[key])) m.set(l[key], []); m.get(l[key]).push(l.tag_id); } return m; };
      const slot = (name) => places.filter((p) => p.slot === name).map((p) => p.video_id);
      const set = {};
      for (const s of settings) { try { set[s.key] = JSON.parse(s.value); } catch { set[s.key] = null; } }
      const out = { videos, tagsOf: group(links, 'video_id'), seriesTagsOf: group(seriesLinks, 'series_id'), categories, series, groups, tags, featured: slot('featured'), pinned: slot('pinned'), settings: set };
      out.heat = Object.fromEntries(got.heat.map((r) => [r.video_id, r.viewers]));
      out.subsReady = (() => { try { return JSON.parse(got.subsReady[0]?.value || '{}') || {}; } catch { return {}; } })();
      if (admin) Object.assign(out, { lives: got.lives, members: got.members, liveInputs: got.liveInputs, invites: got.invites, stats: statsOf(got.stats) });
      if (scanAt !== null) out.scan = { at: Number(res[names.length][0]?.value) || 0, raw: res[names.length + 1][0]?.value || null };
      return out;
    },

    /* ---------- PikPak 的掃描結果：存一份在資料庫，每一台後台共用（FR-039） ----------
       放在 meta（只給後台自己用的值）：scan 是整份結果的 JSON，scan_at 是掃描的時間（毫秒），scan_claim 是「有人正在背景重新掃描」的記號 */
    async saveScan(at, json) {
      const put = (key, value) => q('INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', key, value);
      await batch([put('scan', json), put('scan_at', String(at))]);
    },
    async loadScan() {
      await init();
      const r = await one("SELECT value FROM meta WHERE key = 'scan'");
      return r ? r.value : null;
    },
    // 內容與時間一起讀（FR-057：點開影片才查 MKV 字幕，查到之後要改回共用的那一份；重新掃描前拿最新的一份沿用查過的結果）。
    // unlessAt：資料庫那一份的時間和它一樣時不搬內容（raw 是 null），省得把整份再讀一次
    async loadScanWithAt(unlessAt = null) {
      await init();
      const body = unlessAt === null ? q("SELECT value FROM meta WHERE key = 'scan'")
        : q("SELECT value FROM meta WHERE key = 'scan' AND ? <> COALESCE((SELECT value FROM meta WHERE key = 'scan_at'), '')", String(unlessAt));
      const [a, b] = (await db.batch([q("SELECT value FROM meta WHERE key = 'scan_at'"), body])).map((r) => r.results || []);
      return { at: Number(a[0]?.value) || 0, raw: b[0]?.value || null };
    },
    // 只有資料庫那一份的時間還是 expect 時才換掉（中間有別台存了新的，就不蓋掉它）。回傳有沒有換成
    async saveScanIf(at, json, expect) {
      await init();
      const guard = "(SELECT value FROM meta WHERE key = 'scan_at') = ?";
      const res = await db.batch([
        q(`UPDATE meta SET value = ? WHERE key = 'scan' AND ${guard}`, json, String(expect)),
        q(`UPDATE meta SET value = ? WHERE key = 'scan_at' AND value = ?`, String(at), String(expect)),
      ]);
      return !!(res[1].meta && res[1].meta.changes);
    },
    // 背景重新掃描之前先佔位：hold 毫秒內已經有別台佔了就回傳 false，不要好幾台同時去掃同一個 PikPak
    async claimScan(now, hold) {
      await init();
      const r = await q(`INSERT INTO meta (key, value) VALUES ('scan_claim', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value WHERE CAST(meta.value AS INTEGER) < ?`, String(now), now - hold).run();
      return !!(r.meta && r.meta.changes);
    },

    /* ---------- MKV 內建的字幕抽好了（母版-FR-008，見 backend/mkvsubs.js） ----------
       meta 的 subs_ready 是 { 影片代號: 大小-修改時間 }。在資料庫裡一次改好一筆（json_set），兩台後台同時記也不會蓋掉對方的 */
    async markSubs(id, fp) {
      if (!/^[0-9a-f]{12}$/.test(id)) throw fail('影片代號不對');
      await run(`INSERT INTO meta (key, value) VALUES ('subs_ready', json_object(?1, ?2))
        ON CONFLICT(key) DO UPDATE SET value = json_set(CASE WHEN json_valid(meta.value) THEN meta.value ELSE '{}' END, '$."' || ?1 || '"', ?2)`, id, String(fp));
    },

    // 一支影片抽好的是哪一版（大小-修改時間）；沒抽過是 null（FR-057：/api/subs/影片代號 標 ready 用）
    async subsReadyOf(id) {
      await init();
      if (!/^[0-9a-f]{12}$/.test(id)) return null;
      const r = await one(`SELECT json_extract(value, '$."' || ? || '"') AS fp FROM meta WHERE key = 'subs_ready' AND json_valid(value)`, id);
      return r && r.fp != null ? String(r.fp) : null;
    },

    /* ---------- R2 裡的片庫清單（FR-041）：上片管線同步時列一次儲存桶，結果存在 meta 的 r2_scan，每一台後台共用 ---------- */
    async saveR2(json) { await run("INSERT INTO meta (key, value) VALUES ('r2_scan', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value", json); },
    async loadR2() {
      await init();
      const r = await one("SELECT value FROM meta WHERE key = 'r2_scan'");
      return r ? r.value : null;
    },

    /* ---------- 影片 ---------- */

    // 一支影片目前的狀態（沒匯入過就是 null）。送影片前檢查用，只查一欄，很快。
    async statusOf(id) {
      await init();
      const r = await one('SELECT status FROM videos WHERE id = ?', id);
      return r ? r.status : null;
    },

    // 隱形水印（FR-043）：一支影片的狀態、位置與水印設定（送分段影片前檢查用，一趟查完）；沒有這支影片回傳 null
    async wmOf(id) {
      await init();
      return one('SELECT status, path, wm FROM videos WHERE id = ?', id);
    },
    // 存水印設定（物件，或 null 清空）
    async setWm(id, wm) {
      if (!(await exists('videos', id))) throw fail('找不到這支影片', 404);
      await run('UPDATE videos SET wm = ?, updated_at = ? WHERE id = ?', wm ? JSON.stringify(wm) : null, now(), id);
    },
    // 校驗時要比對的人：全部會員的代號與暱稱
    async memberNames() { await init(); return all('SELECT id, name FROM members ORDER BY created_at'); },

    // 匯入：PikPak 裡的檔案變成資料庫裡的影片（預設是草稿）。已經匯入過的不會重複。
    // 每一項可以帶 seriesId：檔名寫了季與集、要歸進某個系列的（見 backend/admin.js 的匯入），存成「系列中的一集」
    async importVideos(items, status = 'draft') {
      if (!STATUSES.includes(status)) throw fail('狀態不對');
      const t = now();
      await batch(items.map((it) => q(
        'INSERT OR IGNORE INTO videos (id, path, status, form, series_id, created_at, updated_at, published_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
        it.id, it.path, status, it.seriesId ? 'episode' : null, it.seriesId || null, t, t, status === 'published' ? t : null)));
    },

    /*
     * 改一支影片。
     * known：呼叫的人已經讀過全部資料時，把「有哪些分類、系列」交進來（{ categories: Set, series: Set }），
     *        這裡就不用為了確認「有沒有這個東西」再各問資料庫一趟。
     * shared：這支影片是系列中的一集時，分類與標籤是整個系列共用的（{ seriesId, categoryId?, tags? }），
     *        和影片自己的修改放在同一趟一起存。
     */
    async updateVideo(id, patch, { known = null, shared = null } = {}) {
      const has = async (table, key) => (known ? known[table].has(key) : exists(table, key));
      if (!known && !(await exists('videos', id))) throw fail('找不到這支影片', 404);
      const sets = [], args = [];
      for (const [key, [col, max]] of Object.entries(TEXT)) {
        if (key in patch) { sets.push(`${col} = ?`); args.push(text(patch[key], max)); }
      }
      for (const [key, col] of Object.entries(INT)) {
        if (key in patch) {
          const v = int(patch[key]);
          if (v === undefined) throw fail('季與集要填整數');
          sets.push(`${col} = ?`); args.push(v);
        }
      }
      if ('form' in patch) {
        if (patch.form !== null && !FORMS.includes(patch.form)) throw fail('形態不對');
        sets.push('form = ?'); args.push(patch.form);
      }
      if ('categoryId' in patch) {
        if (patch.categoryId && !(await has('categories', patch.categoryId))) throw fail('找不到這個分類');
        sets.push('category_id = ?'); args.push(patch.categoryId || null);
      }
      if ('seriesId' in patch) {
        if (patch.seriesId && !(await has('series', patch.seriesId))) throw fail('找不到這個系列');
        sets.push('series_id = ?'); args.push(patch.seriesId || null);
      }
      const list = [];
      if (sets.length) list.push(q(`UPDATE videos SET ${sets.join(', ')}, updated_at = ? WHERE id = ?`, ...args, now(), id));
      if (Array.isArray(patch.tags)) {
        const ids = [...new Set(patch.tags.map(String))];
        list.push(q('DELETE FROM video_tags WHERE video_id = ?', id));
        for (const tag of ids) list.push(q('INSERT OR IGNORE INTO video_tags (video_id, tag_id) SELECT ?, id FROM tags WHERE id = ?', id, tag));
      }
      if (shared) {
        if (!(await has('series', shared.seriesId))) throw fail('找不到這個系列');
        if (shared.categoryId && !(await has('categories', shared.categoryId))) throw fail('找不到這個分類');
        list.push(...sharedStatements(shared));
      }
      if ('status' in patch) list.push(...(await this.statusStatements(id, patch.status)));
      await batch(list);
    },

    async statusStatements(id, status) {
      if (!STATUSES.includes(status)) throw fail('狀態不對');
      const t = now();
      return [q(`UPDATE videos SET status = ?, updated_at = ?, published_at = CASE WHEN ? = 'published' AND (published_at IS NULL OR status <> 'published') THEN ? ELSE published_at END WHERE id = ?`,
        status, t, status, t, id)];
    },

    async setStatus(id, status) {
      if (!(await exists('videos', id))) throw fail('找不到這支影片', 404);
      await batch(await this.statusStatements(id, status));
    },

    // 片長與畫面大小：管理端讀到影片的基本資訊後存起來，網站就不用每次重讀
    async saveFacts(id, facts) {
      const secs = Number(facts.secs), w = Number(facts.width), h = Number(facts.height);
      if (!(secs > 0 && secs < 1e6) || !(w > 0 && w < 20000) || !(h > 0 && h < 20000)) throw fail('影片資訊不對');
      await run('UPDATE videos SET secs = ?, width = ?, height = ? WHERE id = ?', secs, Math.round(w), Math.round(h), id);
    },

    // 第一幀縮圖（FR-047）：這支影片截好的那一張叫什麼名字（沒有就是 null）；換成新的一張時回傳舊的名字，讓呼叫的人把舊圖刪掉
    async frameOf(id) {
      await init();
      const r = await one('SELECT frame FROM videos WHERE id = ?', id);
      return r ? r.frame || null : undefined;   // undefined：沒有這支影片
    },
    async setFrame(id, name) {
      const old = await this.frameOf(id);
      if (old === undefined) throw fail('找不到這支影片', 404);
      await run('UPDATE videos SET frame = ? WHERE id = ?', name, id);
      return old;
    },

    // 從資料庫移除（PikPak 裡的檔案不受影響）
    // 檔案在 PikPak 裡被搬到別的資料夾：影片代號是從位置算出來的，搬了就會變。
    // 把這支影片在資料庫裡的東西（狀態與內容、標籤、版位、每位會員的觀看進度）整組換到新的代號與位置
    async moveVideo(from, to, path) {
      await batch([
        q('UPDATE videos SET id = ?, path = ?, updated_at = ? WHERE id = ?', to, path, now(), from),
        q('UPDATE OR REPLACE video_tags SET video_id = ? WHERE video_id = ?', to, from),
        q('UPDATE OR REPLACE placements SET video_id = ? WHERE video_id = ?', to, from),
        q('UPDATE OR REPLACE progress SET video_id = ? WHERE video_id = ?', to, from),
      ]);
    },

    async removeVideo(id) {
      await batch([
        q('DELETE FROM video_tags WHERE video_id = ?', id),
        q('DELETE FROM placements WHERE video_id = ?', id),
        q('DELETE FROM videos WHERE id = ?', id),
      ]);
    },

    /* ---------- 分類（首頁左側選單的大類） ---------- */
    async createCategory(name) {
      const n = text(name, 20);
      if (!n) throw fail('分類要有名稱');
      const id = 'c' + hex();
      const max = (await one('SELECT MAX(sort) AS m FROM categories'))?.m ?? -1;
      await run('INSERT INTO categories (id, name, sort) VALUES (?, ?, ?)', id, n, max + 1);
      return id;
    },
    async updateCategory(id, patch) {
      if (!(await exists('categories', id))) throw fail('找不到這個分類', 404);
      const n = text(patch.name, 20);
      if (!n) throw fail('分類要有名稱');
      await run('UPDATE categories SET name = ? WHERE id = ?', n, id);
    },
    // 刪除分類：裡面的影片（與系列）不會被刪，只是變成「未分類」
    async removeCategory(id) {
      await batch([q('UPDATE videos SET category_id = NULL WHERE category_id = ?', id), q('UPDATE series SET category_id = NULL WHERE category_id = ?', id), q('DELETE FROM categories WHERE id = ?', id)]);
    },
    async orderCategories(ids) { await batch(ids.map((id, i) => q('UPDATE categories SET sort = ? WHERE id = ?', i, id))); },

    /* ---------- 系列 ---------- */
    async createSeries(name, note) {
      const n = text(name, 60);
      if (!n) throw fail('系列要有名稱');
      const id = 's' + hex();
      const max = (await one('SELECT MAX(sort) AS m FROM series'))?.m ?? -1;
      await run('INSERT INTO series (id, name, note, sort) VALUES (?, ?, ?, ?)', id, n, text(note, 400) || '', max + 1);
      return id;
    },
    async updateSeries(id, patch) {
      if (!(await exists('series', id))) throw fail('找不到這個系列', 404);
      if ('name' in patch) { const n = text(patch.name, 60); if (!n) throw fail('系列要有名稱'); await run('UPDATE series SET name = ? WHERE id = ?', n, id); }
      if ('note' in patch) await run('UPDATE series SET note = ? WHERE id = ?', text(patch.note, 400) || '', id);
    },
    async removeSeries(id) {
      await batch([q('UPDATE videos SET series_id = NULL WHERE series_id = ?', id), q('DELETE FROM series_tags WHERE series_id = ?', id), q('DELETE FROM series WHERE id = ?', id)]);
    },
    async orderSeries(ids) { await batch(ids.map((id, i) => q('UPDATE series SET sort = ? WHERE id = ?', i, id))); },

    /* ---------- 標籤 ---------- */
    async createGroup(name) {
      const n = text(name, 30);
      if (!n) throw fail('分組要有名稱');
      const id = 'g' + hex();
      const max = (await one('SELECT MAX(sort) AS m FROM tag_groups'))?.m ?? -1;
      await run('INSERT INTO tag_groups (id, name, sort) VALUES (?, ?, ?)', id, n, max + 1);
      return id;
    },
    async updateGroup(id, name) {
      const n = text(name, 30);
      if (!n) throw fail('分組要有名稱');
      await run('UPDATE tag_groups SET name = ? WHERE id = ?', n, id);
    },
    async removeGroup(id) {
      await batch([q('UPDATE tags SET group_id = NULL WHERE group_id = ?', id), q('DELETE FROM tag_groups WHERE id = ?', id)]);
    },
    async orderGroups(ids) { await batch(ids.map((id, i) => q('UPDATE tag_groups SET sort = ? WHERE id = ?', i, id))); },

    async createTag(groupId, name) {
      const n = text(name, 30);
      if (!n) throw fail('標籤要有名稱');
      if (groupId && !(await exists('tag_groups', groupId))) throw fail('找不到這個分組');
      const dup = await one('SELECT id FROM tags WHERE name = ?', n);
      if (dup) return dup.id;   // 同名的標籤只留一個
      const id = 't' + hex();
      const max = (await one('SELECT MAX(sort) AS m FROM tags'))?.m ?? -1;
      await run('INSERT INTO tags (id, group_id, name, sort) VALUES (?, ?, ?, ?)', id, groupId || null, n, max + 1);
      return id;
    },
    async updateTag(id, patch) {
      if (!(await exists('tags', id))) throw fail('找不到這個標籤', 404);
      if ('name' in patch) { const n = text(patch.name, 30); if (!n) throw fail('標籤要有名稱'); await run('UPDATE tags SET name = ? WHERE id = ?', n, id); }
      if ('groupId' in patch) await run('UPDATE tags SET group_id = ? WHERE id = ?', patch.groupId || null, id);
    },
    async removeTag(id) { await batch([q('DELETE FROM video_tags WHERE tag_id = ?', id), q('DELETE FROM series_tags WHERE tag_id = ?', id), q('DELETE FROM tags WHERE id = ?', id)]); },

    /* ---------- AniList ---------- */
    // 存或清除 AniList 的資料。kind 是 series（整部作品）或 videos（單支影片）；data 是 null 代表解除連結
    async setAniList(kind, id, data) {
      if (!['series', 'videos'].includes(kind)) throw fail('不對的位置');
      if (!(await exists(kind, id))) throw fail(kind === 'series' ? '找不到這個系列' : '找不到這支影片', 404);
      await run(`UPDATE ${kind} SET anilist = ? WHERE id = ?`, data ? JSON.stringify(data) : null, id);
    },
    // AniList 的標籤：放進「AniList」這個標籤分組（沒有就建立），同名的標籤沿用已有的，回傳標籤代號
    async aniListTags(names) {
      if (!names.length) return [];
      await init();
      const g = await one('SELECT id FROM tag_groups WHERE name = ?', 'AniList');
      const groupId = g ? g.id : await this.createGroup('AniList');
      const ids = [];
      for (const n of names) ids.push(await this.createTag(groupId, n));
      return [...new Set(ids)];
    },
    async orderTags(ids) { await batch(ids.map((id, i) => q('UPDATE tags SET sort = ? WHERE id = ?', i, id))); },

    /* ---------- 會員 ---------- */
    async memberById(id) { await init(); return one('SELECT * FROM members WHERE id = ?', id); },
    async memberByEmail(email) { await init(); return one('SELECT * FROM members WHERE email = ?', email); },
    async listMembers() { await init(); return all(SQL.members); },
    async createMember({ email, name, passHash, status, invite }) {
      const id = 'm' + hex();
      await run('INSERT INTO members (id, email, name, pass_hash, status, invite, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)', id, email, name, passHash, status, invite || null, now());
      return id;
    },
    async loginOk(id) { await run('UPDATE members SET fail_count = 0, locked_until = NULL, last_login_at = ? WHERE id = ?', now(), id); },
    // 密碼輸入錯誤：累計次數；滿 8 次就鎖 15 分鐘
    async loginFail(id) {
      await run(`UPDATE members SET fail_count = fail_count + 1,
        locked_until = CASE WHEN fail_count + 1 >= 8 THEN ? ELSE locked_until END WHERE id = ?`, new Date(Date.now() + 15 * 60000).toISOString(), id);
    },
    async setPassword(id, passHash) { await run('UPDATE members SET pass_hash = ?, fail_count = 0, locked_until = NULL WHERE id = ?', passHash, id); },
    async updateMember(id, patch) {
      if (!(await exists('members', id))) throw fail('找不到這位會員', 404);
      if ('status' in patch) {
        if (!MEMBER_STATUSES.includes(patch.status)) throw fail('狀態不對');
        await run('UPDATE members SET status = ? WHERE id = ?', patch.status, id);
      }
      if ('role' in patch) {
        if (!['member', 'admin'].includes(patch.role)) throw fail('身分不對');
        await run('UPDATE members SET role = ? WHERE id = ?', patch.role, id);
      }
      if ('name' in patch) { const n = text(patch.name, 16); if (!n) throw fail('暱稱不能是空的'); await run('UPDATE members SET name = ? WHERE id = ?', n, id); }
    },
    // 刪除會員：他的觀看進度與直播綁定一起刪掉（Cloudflare 上的直播輸入不受影響，可以再綁給別的帳號）
    async removeMember(id) { await batch([q('DELETE FROM progress WHERE member_id = ?', id), q('DELETE FROM lives WHERE member_id = ?', id), q('DELETE FROM members WHERE id = ?', id)]); },

    /* ---------- 直播：一個帳號一個直播 ---------- */
    async listLives() { await init(); return all(SQL.lives); },
    async liveOf(memberId) { await init(); return one('SELECT * FROM lives WHERE member_id = ?', memberId); },
    // 每個直播連同它的主人：暱稱與帳號狀態（網站只顯示「可以登入」的帳號的直播，見 backend/streams.js）
    // joined 是這位會員註冊的時間；about、bio 是節目介紹與主播的自我介紹；video_uid、started_at 見下面的 markOnAir
    async liveHosts() { await init(); return all('SELECT l.id, l.member_id, l.input_id, l.title, l.about, l.bio, l.video_uid, l.started_at, m.name, m.status, m.created_at AS joined FROM lives l JOIN members m ON m.id = l.member_id ORDER BY l.created_at'); },
    // 記下「這一場開播了」，回傳這一場的開播時間。同一場（影片代號相同）已經記過就不動，所以時間是第一次發現的那一刻；
    // 好幾台後台同時發現也只有第一個寫得進去
    async markOnAir(memberId, videoUid) {
      await run('UPDATE lives SET video_uid = ?, started_at = ? WHERE member_id = ? AND (video_uid IS NULL OR video_uid <> ?)', videoUid, now(), memberId, videoUid);
      return (await one('SELECT started_at FROM lives WHERE member_id = ?', memberId))?.started_at || null;
    },
    // 記下「停播了」：下一次開播就是新的一場、新的開播時間
    async markOffAir(memberId) { await run('UPDATE lives SET video_uid = NULL, started_at = NULL WHERE member_id = ? AND video_uid IS NOT NULL', memberId); },
    // 綁定或修改這個帳號的直播。這個帳號已經有直播時是「修改那一筆」，所以一個帳號永遠只有一個；
    // 直播輸入已經綁在別的帳號上時拒絕，所以一個直播輸入也只屬於一個帳號。
    // patch：{ inputId?, title?, about?, bio? }，沒給的欄位沿用原本的；第一次綁定一定要有 inputId
    async setLive(memberId, patch) {
      if (!(await exists('members', memberId))) throw fail('找不到這位會員', 404);
      const cur = await one('SELECT * FROM lives WHERE member_id = ?', memberId);
      const inputId = 'inputId' in patch ? String(patch.inputId ?? '').trim().toLowerCase() : cur ? cur.input_id : '';
      if (!/^[0-9a-f]{32}$/.test(inputId)) throw fail('直播輸入識別碼要是 32 個字（0-9、a-f），請從 Cloudflare 後台的「即時輸入」複製');
      if (await one('SELECT 1 AS x FROM lives WHERE input_id = ? AND member_id <> ?', inputId, memberId)) throw fail('這個直播輸入已經綁在另一個帳號上了。一個直播輸入只能給一個帳號', 409);
      const title = 'title' in patch ? text(patch.title, 60) || '' : cur ? cur.title : '';
      // 節目介紹最多 300 個字、主播的自我介紹最多 200 個字（直播頁的資訊區用，FR-035）
      const about = 'about' in patch ? text(patch.about, 300) || '' : cur ? cur.about : '';
      const bio = 'bio' in patch ? text(patch.bio, 200) || '' : cur ? cur.bio : '';
      const t = now();
      // 換了直播輸入：原本記著的「這一場」不算數了，清掉，等後台重新發現
      if (cur && cur.input_id !== inputId) await run('UPDATE lives SET video_uid = NULL, started_at = NULL WHERE member_id = ?', memberId);
      if (cur) await run('UPDATE lives SET input_id = ?, title = ?, about = ?, bio = ?, updated_at = ? WHERE member_id = ?', inputId, title, about, bio, t, memberId);
      else await run('INSERT INTO lives (member_id, id, input_id, title, about, bio, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)', memberId, 'l' + hex(), inputId, title, about, bio, t, t);
    },
    // 解除綁定：只拿掉這個帳號和直播輸入的關係，Cloudflare 上的直播輸入還在
    async removeLive(memberId) { await run('DELETE FROM lives WHERE member_id = ?', memberId); },

    /* ---------- 即時輸入的清單：Cloudflare 上有哪些，哪些還沒綁給帳號（待用） ---------- */
    // 每一個即時輸入，連同它現在綁在哪個帳號上（member_id 是 NULL = 待用）
    async listLiveInputs() { await init(); return all(SQL.liveInputs); },
    // 整份換掉：tools/stream-inputs.mjs 把 Cloudflare 上現有的全部交過來，這裡就照那一份。
    // 已經綁好的帳號不受影響（綁定記在 lives）。list：[{ id, name, createdAt }]
    async setLiveInputs(list) {
      if (!Array.isArray(list) || list.length > 200) throw fail('清單不對');
      const rows = new Map();
      for (const it of list) {
        const id = String(it?.id ?? '').trim().toLowerCase();
        if (!/^[0-9a-f]{32}$/.test(id)) throw fail('清單裡有格式不對的識別碼（要 32 個字，0-9、a-f）');
        const at = String(it.createdAt ?? '');
        rows.set(id, [id, text(it.name, 60) || '', Number.isNaN(Date.parse(at)) ? '' : new Date(at).toISOString()]);
      }
      await batch([q('DELETE FROM live_inputs'), ...[...rows.values()].map((r) => q('INSERT INTO live_inputs (input_id, name, created_at) VALUES (?, ?, ?)', ...r))]);
    },

    /* ---------- 觀看進度 ---------- */
    async progressOf(memberId) {
      await init();
      const rows = await all('SELECT video_id, at, secs, done, updated_at FROM progress WHERE member_id = ? ORDER BY updated_at DESC LIMIT 300', memberId);
      const out = {};
      for (const r of rows) out[r.video_id] = { at: r.at, secs: r.secs, done: !!r.done, t: Date.parse(r.updated_at) || 0 };
      return out;
    },
    async saveProgress(memberId, videoId, p) {
      const at = Number(p.at), secs = Number(p.secs);
      if (!(at >= 0 && at < 1e6) || !(secs >= 0 && secs < 1e6)) throw fail('進度不對');
      await run(`INSERT INTO progress (member_id, video_id, at, secs, done, updated_at) VALUES (?, ?, ?, ?, ?, ?)
        ON CONFLICT(member_id, video_id) DO UPDATE SET at = excluded.at, secs = excluded.secs, done = excluded.done, updated_at = excluded.updated_at`,
      memberId, videoId, at, secs, p.done ? 1 : 0, now());
    },

    // 觀看統計：每支影片有幾位會員看過、幾位看完（從觀看進度算出來，不另外記錄）
    async viewStats() {
      await init();
      return statsOf(await all(SQL.stats));
    },

    /* ---------- 邀請碼 ---------- */
    async listInvites() { await init(); return all(SQL.invites); },
    async createInvite(note, maxUses) {
      const n = Number(maxUses);
      const code = [...crypto.getRandomValues(new Uint8Array(8))].map((b) => 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'[b % 32]).join('');
      await run('INSERT INTO invites (code, note, max_uses, created_at) VALUES (?, ?, ?, ?)', code, text(note, 60) || '', Number.isInteger(n) && n >= 0 && n <= 10000 ? n : 1, now());
      return code;
    },
    async removeInvite(code) { await run('DELETE FROM invites WHERE code = ?', code); },
    // 用掉一次邀請碼：還有名額才成功
    async useInvite(code) {
      await init();
      const r = await q('UPDATE invites SET used = used + 1 WHERE code = ? AND (max_uses = 0 OR used < max_uses)', code).run();
      return !!(r.meta && r.meta.changes);
    },

    /* ---------- 只給後台自己用的值（例如登入狀態的簽章鑰匙），不會送到任何畫面 ---------- */
    async secret(key, make) {
      await init();
      const r = await one('SELECT value FROM meta WHERE key = ?', key);
      if (r) return r.value;
      const v = make();
      await q('INSERT OR IGNORE INTO meta (key, value) VALUES (?, ?)', key, v).run();
      return (await one('SELECT value FROM meta WHERE key = ?', key)).value;
    },

    /* ---------- 版位與設定 ---------- */
    async setSlot(slot, ids) {
      if (!SLOTS.includes(slot)) throw fail('沒有這個版位');
      const unique = [...new Set(ids.map(String))].slice(0, 50);
      await batch([q('DELETE FROM placements WHERE slot = ?', slot), ...unique.map((id, i) => q('INSERT INTO placements (slot, video_id, sort) VALUES (?, ?, ?)', slot, id, i))]);
    },
    async setSetting(key, value) {
      await run('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', key, JSON.stringify(value));
    },
    // 讀一項設定（沒有、或讀不懂就是 null）。廣告版位（母版-FR-007）改一個版位之前先讀整份
    async getSetting(key) {
      await init();
      const r = await one('SELECT value FROM settings WHERE key = ?', key);
      try { return r ? JSON.parse(r.value) : null; } catch { return null; }
    },
  };
}
