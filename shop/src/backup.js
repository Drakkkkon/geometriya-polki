import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { cfg } from './config.js';
import { backupTo, all, setting, setSetting } from './db.js';
import { sha256 } from './util.js';

const DIR = path.join(cfg.data, 'backups');
const stamp = () => new Date(Date.now() + 5 * 3600e3).toISOString().slice(0, 19).replace(/[:T]/g, '-');
/** Целостная копия базы на ходу, без остановки магазина. Сразу проверяется. */
export function backup(tag = 'manual') {
  let f = path.join(DIR, `shop-${stamp()}-${tag}.db`), i = 1; while (fs.existsSync(f)) f = path.join(DIR, `shop-${stamp()}-${tag}-${++i}.db`);
  backupTo(f); const r = check(f); if (!r.ok) throw new Error('Копия повреждена: ' + r.error); return { file: path.basename(f), ...r, size: fs.statSync(f).size };
}
export function check(file) {
  let d; try { d = new DatabaseSync(file, { readOnly: true }); const v = d.prepare('PRAGMA integrity_check').get().integrity_check, n = t => d.prepare(`SELECT count(*) n FROM ${t}`).get().n; return { ok: v === 'ok', error: v, books: n('books'), photos: n('photos'), orders: n('orders') }; }
  catch (e) { return { ok: false, error: e.message }; } finally { try { d?.close(); } catch {} }
}
export const list = () => fs.readdirSync(DIR).filter(f => f.endsWith('.db')).map(f => ({ f, size: fs.statSync(path.join(DIR, f)).size, at: fs.statSync(path.join(DIR, f)).mtimeMs })).sort((a, b) => b.at - a.at);
export const filePath = f => /^[\w.-]+\.db$/.test(f) && fs.existsSync(path.join(DIR, f)) ? path.join(DIR, f) : null;
/** Раз в сутки. Храним 14 ежедневных копий; ручные и сделанные перед обновлением не удаляем. */
export function autoBackup() {
  const auto = list().filter(x => x.f.endsWith('-auto.db')); if (auto[0] && Date.now() - auto[0].at < 23 * 3600e3) return;
  backup('auto'); for (const x of auto.slice(13)) fs.unlinkSync(path.join(DIR, x.f));
}
/** Снимки, записанные в базе, но пропавшие с диска. */
export const missingOriginals = () => all('SELECT original FROM photos').filter(p => !fs.existsSync(path.join(cfg.data, 'originals', p.original))).map(p => p.original);

/** Вторая копия: свежая база и все оригиналы снимков в другой папке (другой диск, сетевая папка офиса). Уже перенесённое не трогаем, из копии ничего не удаляем.
    Каждый файл сначала пишется под временным именем, читается обратно и сверяется по SHA-256. */
export async function mirror(to = cfg.mirror) {
  if (!to) throw new Error('Не указана папка BACKUP_MIRROR'); const P = fs.promises, root = path.resolve(to);
  if ((root + path.sep).startsWith(cfg.data + path.sep)) throw new Error('Вторая копия должна лежать вне папки с данными магазина, лучше на другом диске');
  try { await P.access(path.dirname(root)); } catch { throw new Error('Нет доступа к ' + root); }
  await P.mkdir(path.join(root, 'backups'), { recursive: true });
  const put = async (src, dst, sha) => { const b = await P.readFile(src), h = sha256(b); if (sha && h !== sha) return 'broken'; await P.mkdir(path.dirname(dst), { recursive: true }); await P.writeFile(dst + '.part', b); if (sha256(await P.readFile(dst + '.part')) !== h) { await P.rm(dst + '.part', { force: true }); throw new Error('Файл записан с ошибкой: ' + dst); } await P.rename(dst + '.part', dst); return 'ok'; };
  const db = list()[0]; if (!db) throw new Error('Сначала нужна копия базы'); await put(path.join(DIR, db.f), path.join(root, 'backups', db.f)); if (!check(path.join(root, 'backups', db.f)).ok) throw new Error('Вторая копия базы повреждена');
  const r = { db: db.f, copied: 0, had: 0, lost: [], broken: [] };
  for (const p of all('SELECT original, sha FROM photos')) {
    const src = path.join(cfg.data, 'originals', p.original), dst = path.join(root, 'originals', p.original); const [a, b] = await Promise.all([src, dst].map(f => P.stat(f).catch(() => null)));
    if (b && (!a || a.size === b.size)) { r.had++; continue; } if (!a) { r.lost.push(p.original); continue; } if (await put(src, dst, p.sha) === 'broken') r.broken.push(p.original); else r.copied++;
  }
  // Ежедневные копии базы во второй папке храним 60 дней, ручные всегда.
  for (const f of (await P.readdir(path.join(root, 'backups'))).filter(f => f.endsWith('-auto.db')).sort().reverse().slice(60)) await P.rm(path.join(root, 'backups', f));
  return r;
}

let busy = false;
/** Раз в сутки переносит копию во вторую папку и запоминает итог: сводка и страница копий предупредят, если вторая копия устарела. */
export async function autoMirror(force) {
  if (!cfg.mirror || busy) return null; const last = mirrorState(); if (!force && last.ok && Date.now() - last.at < 23 * 3600e3) return null; busy = true;
  try { const r = await mirror(); setSetting('mirror_last', JSON.stringify({ ok: !r.broken.length, at: Date.now(), ...r, lost: r.lost.length, broken: r.broken.length })); return r; }
  catch (e) { setSetting('mirror_last', JSON.stringify({ ...last, error: e.message, tried: Date.now() })); if (force) throw e; return null; } finally { busy = false; }
}
export const mirrorState = () => { try { return JSON.parse(setting('mirror_last', '{}')); } catch { return {}; } };
/** Одна строка для сводки, если с копиями непорядок. */
export function trouble() {
  const l = list()[0], m = mirrorState(); if (!l || Date.now() - l.at > 50 * 3600e3) return 'Резервной копии базы нет больше двух суток';
  if (!cfg.mirror) return cfg.live ? 'Вторая копия не настроена: база и снимки лежат на одном диске' : ''; if (m.error) return 'Вторая копия не сделана: ' + m.error; return m.at && Date.now() - m.at < 50 * 3600e3 ? '' : 'Вторая копия старше двух суток';
}
