#!/usr/bin/env node
/**
 * 列出 PikPak 網路硬碟裡的檔案。只讀，不會新增、修改或刪除任何東西。
 *
 * 用途：確認放進 PikPak 的檔案（logo、橫幅、.nfo）後台看不看得到。
 * 用法：
 *   node tools/dav-list.mjs           ← 最上層，以及每個資料夾的下一層
 *   node tools/dav-list.mjs /video    ← 只看某個資料夾，以及它的下一層
 *
 * 帳號密碼從鑰匙圈讀（要先執行過 sh tools/dav-login.sh），不會印出來。
 */
import { execFileSync } from 'node:child_process';
import { listFolder } from '../backend/pikpak.js';

import { keychainName } from './instance.mjs';
const SERVICE = keychainName('pikpak-webdav');
const run = (args) => execFileSync('/usr/bin/security', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });

let auth = null;
try {
  const meta = run(['find-generic-password', '-s', SERVICE]);
  const pass = run(['find-generic-password', '-s', SERVICE, '-w']).replace(/\r?\n$/, '');
  const acct = (meta.match(/"acct"<blob>="([^"]*)"/) || [])[1];
  if (acct && pass) auth = 'Basic ' + Buffer.from(acct + ':' + pass).toString('base64');
} catch { /* 下面統一提示 */ }
if (!auth) {
  console.log('鑰匙圈裡還沒有帳號密碼。請先執行：sh tools/dav-login.sh');
  process.exit(2);
}

const cfg = { origin: new URL(process.env.DAV_URL || 'https://dav.pikpak.ai').origin, auth };
const start = encodeURI(('/' + (process.argv[2] || '') + '/').replace(/\/+/g, '/'));
const size = (b) => (b >= 1048576 ? (b / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(b / 1024)) + ' KB');
const two = (n) => String(n).padStart(2, '0');
const when = (t) => {
  if (!t) return '';
  const d = new Date(t);
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())} ${two(d.getHours())}:${two(d.getMinutes())}`;
};

async function show(path, depth) {
  const items = await listFolder(cfg, path);
  if (!items.length) console.log(`${'  '.repeat(depth)}（空的）`);
  for (const it of items) {
    console.log(`${'  '.repeat(depth)}${it.dir ? '[資料夾] ' + it.name : `${it.name}　${size(it.bytes)}　${when(it.modified)}`}`);
    if (it.dir && depth < 1) await show(it.path, depth + 1);
  }
}

try {
  console.log(`PikPak：${decodeURI(start)}`);
  await show(start, 0);
} catch (e) {
  const why = { 401: '帳號或密碼不對（換過密碼的話，重新執行 sh tools/dav-login.sh）', 404: '沒有這個資料夾（名稱要和 PikPak 裡一模一樣，大小寫也算）' }[e.status];
  console.log(`讀不到：${why || (e.status ? `PikPak 回應 ${e.status}` : e.message)}`);
  process.exit(1);
}
