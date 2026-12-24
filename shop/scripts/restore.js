// Возврат магазина из копии. Перед этим магазин нужно остановить.
//   npm run restore -- имя-файла.db        вернуть базу из папки data/backups
//   npm run restore -- E:\\polki-copy       вернуть всё из второй копии: базу, оригиналы снимков, лёгкие копии для сайта
import fs from 'node:fs';
import path from 'node:path';
process.removeAllListeners('warning');
const { cfg } = await import('../src/config.js'), { DatabaseSync } = await import('node:sqlite'), die = t => { console.error(t); process.exit(1); };
const a = process.argv[2], B = path.join(cfg.data, 'backups'); if (!a) { console.log('Укажите файл копии или папку второй копии. Здесь есть:\n' + fs.readdirSync(B).join('\n')); process.exit(1); }
const folder = fs.existsSync(a) && fs.statSync(a).isDirectory() ? path.resolve(a) : null; let src;
if (folder) { const d = path.join(folder, 'backups'), l = fs.existsSync(d) ? fs.readdirSync(d).filter(f => f.endsWith('.db')).sort() : []; if (!l.length) die('В этой папке нет копий базы: ' + d); src = path.join(d, process.argv[3] || l.at(-1)); } else src = fs.existsSync(a) ? path.resolve(a) : path.join(B, path.basename(a));
if (!fs.existsSync(src)) die('Нет файла ' + src);
if (await fetch(`http://127.0.0.1:${cfg.port}/health`, { signal: AbortSignal.timeout(1500) }).then(r => r.ok, () => false)) die('Магазин ещё работает. Остановите его и повторите.');
let n; try { const d = new DatabaseSync(src, { readOnly: true }), ok = d.prepare('PRAGMA integrity_check').get().integrity_check; if (ok !== 'ok') throw new Error(ok); n = d.prepare('SELECT (SELECT count(*) FROM books) b, (SELECT count(*) FROM orders) o').get(); d.close(); } catch (e) { die('Копия повреждена: ' + e.message); }
const db = path.join(cfg.data, 'shop.db'), old = path.join(B, `shop-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}-replaced.db`), had = fs.existsSync(db);
if (had) { const w = new DatabaseSync(db); w.exec('PRAGMA wal_checkpoint(TRUNCATE)'); w.close(); fs.copyFileSync(db, old); } for (const s of ['', '-wal', '-shm']) fs.rmSync(db + s, { force: true }); fs.copyFileSync(src, db);
console.log(`База восстановлена: книг ${n.b}, заказов ${n.o}.` + (had ? ` Прежняя сохранена: ${path.basename(old)}` : ''));
if (folder) { const from = path.join(folder, 'originals'); let k = 0; if (fs.existsSync(from)) for (const f of fs.readdirSync(from, { recursive: true })) { const s = path.join(from, f), t = path.join(cfg.data, 'originals', f); if (s.endsWith('.part') || !fs.statSync(s).isFile() || fs.existsSync(t)) continue; fs.mkdirSync(path.dirname(t), { recursive: true }); fs.copyFileSync(s, t); k++; } console.log('Оригиналов снимков возвращено:', k); }
const { rebuildMedia } = await import('../src/photos.js'), r = await rebuildMedia((i, all) => console.log(`Лёгкие копии: ${i} из ${all}`));
console.log(`Снимки для сайта: заново сделано ${r.made}, были на месте ${r.ok}.` + (r.lost.length ? ` Нет оригиналов: ${r.lost.length}.` : '') + (r.broken.length ? ` Повреждены: ${r.broken.join(', ')}.` : '')); process.exit(r.lost.length || r.broken.length ? 2 : 0);
