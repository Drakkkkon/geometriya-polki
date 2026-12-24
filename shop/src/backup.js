import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { cfg } from './config.js';
import { backupTo, all } from './db.js';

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
