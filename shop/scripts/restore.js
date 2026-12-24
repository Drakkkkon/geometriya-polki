// Возврат базы из копии: npm run restore -- имя-файла.db   Магазин перед этим нужно остановить.
import fs from 'node:fs';
import path from 'node:path';
process.removeAllListeners('warning');
const { cfg } = await import('../src/config.js'), { DatabaseSync } = await import('node:sqlite');
const a = process.argv[2]; if (!a) { console.log('Укажите файл копии. Есть такие:\n' + fs.readdirSync(path.join(cfg.data, 'backups')).join('\n')); process.exit(1); }
const src = fs.existsSync(a) ? path.resolve(a) : path.join(cfg.data, 'backups', path.basename(a)); if (!fs.existsSync(src)) { console.error('Нет файла ' + src); process.exit(1); }
if (await fetch(`http://127.0.0.1:${cfg.port}/health`, { signal: AbortSignal.timeout(1500) }).then(r => r.ok, () => false)) { console.error('Магазин ещё работает. Остановите его и повторите.'); process.exit(1); }
const d = new DatabaseSync(src, { readOnly: true }), ok = d.prepare('PRAGMA integrity_check').get().integrity_check; const n = d.prepare('SELECT (SELECT count(*) FROM books) b, (SELECT count(*) FROM orders) o').get(); d.close(); if (ok !== 'ok') { console.error('Копия повреждена: ' + ok); process.exit(1); }
const db = path.join(cfg.data, 'shop.db'), old = path.join(cfg.data, 'backups', `shop-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}-replaced.db`);
if (fs.existsSync(db)) { const w = new DatabaseSync(db); w.exec('PRAGMA wal_checkpoint(TRUNCATE)'); w.close(); fs.copyFileSync(db, old); } for (const s of ['', '-wal', '-shm']) fs.rmSync(db + s, { force: true }); fs.copyFileSync(src, db);
console.log(`Восстановлено: книг ${n.b}, заказов ${n.o}. Прежняя база сохранена: ${path.basename(old)}`); process.exit(0);
