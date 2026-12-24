import fs from 'node:fs';
import path from 'node:path';
import { AsyncLocalStorage } from 'node:async_hooks';
import { DatabaseSync } from 'node:sqlite';
import { cfg, ROOT } from './config.js';

export const DB_FILE = path.join(cfg.data, 'shop.db');
export const db = new DatabaseSync(DB_FILE);
db.exec(`PRAGMA journal_mode=WAL; PRAGMA synchronous=NORMAL; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;
  PRAGMA cache_size=-32000; PRAGMA temp_store=MEMORY; PRAGMA trusted_schema=OFF;`);

const cache = new Map();
const st = sql => { let s = cache.get(sql); if (!s) { s = db.prepare(sql); if (cache.size < 500) cache.set(sql, s); } return s; };
export const all = (sql, ...p) => st(sql).all(...p);
export const get = (sql, ...p) => st(sql).get(...p);
export const run = (sql, ...p) => st(sql).run(...p);

/** Кто сейчас действует: для истории книг и экземпляров. В админке это логин, в фоне «магазин». */
export const actor = new AsyncLocalStorage(); export const who = () => actor.getStore() || 'магазин';

let depth = 0;
/** Транзакция с немедленной блокировкой записи. Вложенный вызов работает внутри внешней. */
export function tx(fn) {
  if (depth) return fn();
  db.exec('BEGIN IMMEDIATE'); depth = 1;
  try { const r = fn(); if (r instanceof Promise) throw new Error('tx: внутри нельзя async'); db.exec('COMMIT'); return r; }
  catch (e) { db.exec('ROLLBACK'); throw e; }
  finally { depth = 0; }
}

export const now = () => Date.now();
export function today() { return new Date(Date.now() + 5 * 3600e3).toISOString().slice(0, 10); } // Казахстан, UTC+5

export function backupTo(file) { db.exec(`VACUUM INTO '${file.replace(/'/g, "''")}'`); return file; }

export function migrate() {
  db.exec('CREATE TABLE IF NOT EXISTS migrations(name TEXT PRIMARY KEY, at INTEGER NOT NULL)');
  const done = new Set(all('SELECT name FROM migrations').map(r => r.name));
  const files = fs.readdirSync(path.join(ROOT, 'migrations')).filter(f => f.endsWith('.sql')).sort();
  const todo = files.filter(f => !done.has(f));
  if (todo.length && done.size) backupTo(path.join(cfg.data, 'backups', `before-${todo[0].replace('.sql', '')}-${Date.now()}.db`));
  for (const f of todo) tx(() => { db.exec(fs.readFileSync(path.join(ROOT, 'migrations', f), 'utf8')); run('INSERT INTO migrations VALUES(?,?)', f, now()); });
  return todo;
}

const setCache = new Map();
export function setting(key, def = '') {
  if (!setCache.has(key)) { const r = get('SELECT value FROM settings WHERE key=?', key); setCache.set(key, r ? r.value : null); }
  const v = setCache.get(key); return v === null ? def : v;
}
export function setSetting(key, value) { run('INSERT INTO settings VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value', key, String(value)); setCache.set(key, String(value)); }
export function bump(key, n = 1) { run('INSERT INTO stats VALUES(?,?,?) ON CONFLICT(day,key) DO UPDATE SET n=n+excluded.n', today(), key, n); }
