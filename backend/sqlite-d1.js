/*
 * 這台電腦用的資料庫：把 Node 內建的 SQLite 包成和 Cloudflare D1 一樣的用法
 * ------------------------------------------------------------
 * 只給 tools/dev.mjs 與測試用，不會上架到 Cloudflare（正式網站直接用 D1）。
 * 支援的用法：db.prepare(sql).bind(...).all() / first() / run()，以及 db.batch([...])（一次送好幾句，每一句各回傳一份結果）。
 */
import { DatabaseSync } from 'node:sqlite';

export function openD1(file) {
  const db = new DatabaseSync(file);
  db.exec('PRAGMA journal_mode = WAL');
  const fix = (args) => args.map((a) => (a === undefined ? null : typeof a === 'boolean' ? Number(a) : a));
  const plain = (row) => (row ? { ...row } : row);
  const statement = (sql, args = []) => ({
    bind: (...a) => statement(sql, fix(a)),
    async all() { return { results: db.prepare(sql).all(...args).map(plain), success: true }; },
    async first(col) { const r = db.prepare(sql).get(...args); return r ? (col ? r[col] : plain(r)) : null; },
    async run() { const r = db.prepare(sql).run(...args); return { success: true, meta: { changes: r.changes } }; },
    // batch 裡的每一句：查詢回傳查到的資料（results），其他回傳改了幾筆（meta.changes），和 D1 的 batch 一樣
    now() {
      if (/^\s*(SELECT|WITH)\b/i.test(sql)) return { results: db.prepare(sql).all(...args).map(plain), success: true };
      return { success: true, meta: { changes: db.prepare(sql).run(...args).changes } };
    },
  });
  return {
    prepare: (sql) => statement(sql),
    async batch(list) {
      db.exec('BEGIN');
      let out;
      try { out = list.map((s) => s.now()); db.exec('COMMIT'); } catch (e) { db.exec('ROLLBACK'); throw e; }
      return out;
    },
    close: () => db.close(),
  };
}
