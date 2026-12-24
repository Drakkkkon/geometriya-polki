import { cfg, VERSION } from './src/config.js';
import { migrate, get, db, actor } from './src/db.js';
import { ensureIndex } from './src/catalog.js';
import { patrol } from './src/channels.js';
import { scanPhotopost } from './src/importer.js';
import { createServer } from './src/http.js';
import { errorPage, activeLocales } from './src/layout.js';
import { UserError } from './src/util.js';
import { releaseExpired } from './src/orders.js';
import { flush } from './src/notify.js';
import { autoBackup, autoMirror } from './src/backup.js';

process.removeAllListeners('warning'); process.on('warning', w => { if (!/SQLite/.test(w.message)) console.warn(w); });
const done = migrate(); if (done.length) console.log('База обновлена:', done.join(', '));
const ix = ensureIndex(); if (ix) console.log('Поисковый указатель собран, книг:', ix);
await import('./src/shop.js'); await import('./src/admin.js'); await import('./src/admin-stock.js');

const server = createServer({
  before(c, p) {
    c.lang = 'ru'; c.route = p; const m = /^\/(kk|en)(\/.*)?$/.exec(p);
    if (m) { if (!activeLocales().includes(m[1])) throw new UserError('Страница не найдена', 404); c.lang = m[1]; c.route = m[2] || '/'; }
    else if (p.length > 1 && p.endsWith('/')) c.redirect(p.replace(/\/+$/, '').replace(/^\/+/, '/') || '/', 301);
  },
  onError: errorPage
});
server.listen(cfg.port, cfg.host, () => {
  console.log(`Геометрия Полки ${VERSION}, ${cfg.live ? 'рабочий' : 'тестовый'} режим: ${cfg.base}`);
  if (!get('SELECT 1 FROM admins')) console.log('Создайте вход в админку: npm run setup');
});
const every = (ms, f) => setInterval(async () => { try { await f(); } catch (e) { console.error('Фоновая задача:', e); } }, ms).unref();
every(60e3, releaseExpired); every(20e3, flush); every(3600e3, autoBackup); every(1800e3, () => autoMirror()); every(60e3, () => actor.run('сверка', () => patrol())); if (cfg.photopost) every(10e3, () => actor.run('Фотопочта', () => scanPhotopost(cfg.photopost, { quiet: cfg.quiet * 1000 }))); every(3600e3, () => db.exec('PRAGMA optimize'));
const stop = () => { server.close(() => process.exit(0)); server.closeIdleConnections(); setTimeout(() => process.exit(0), 8000).unref(); };
process.on('SIGTERM', stop); process.on('SIGINT', stop);
