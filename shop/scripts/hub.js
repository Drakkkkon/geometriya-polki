/* Единый вход для Hub Web Studio и для тех, кто работает с папкой руками: node scripts/hub.js <команда> [--json]
   Ничего своего не делает: вызывает уже существующие команды проекта и отвечает одинаково, текстом или JSON. Описание для Hub: shop/hub.json. */
import fs from 'node:fs'; import path from 'node:path'; import os from 'node:os'; import { spawn, spawnSync } from 'node:child_process';
process.removeAllListeners('warning'); const [cmd, ...rest] = process.argv.slice(2).filter(a => a !== '--json'), JSONL = process.argv.includes('--json');
const { cfg, ROOT, VERSION } = await import('../src/config.js'), PID = path.join(cfg.data, 'server.pid'), LOG = path.join(cfg.data, 'server.log'), local = `http://127.0.0.1:${cfg.port}`;
const end = (ok, o) => { console.log(JSONL ? JSON.stringify({ ok, ...o }) : (o.text || Object.entries(o).map(([k, v]) => `${k}: ${typeof v === 'object' ? JSON.stringify(v) : v}`).join('\n'))); process.exit(ok ? 0 : 1); };
const health = () => fetch(local + '/health', { signal: AbortSignal.timeout(2000) }).then(async r => r.ok ? await r.json().catch(() => ({})) : null, () => null), wait = ms => new Promise(r => setTimeout(r, ms));
const npm = (...a) => { const r = spawnSync(process.platform === 'win32' ? 'npm.cmd' : 'npm', a, { cwd: ROOT, stdio: JSONL ? ['ignore', 2, 2] : 'inherit', shell: process.platform === 'win32' }); return r.status === 0; };
const node = (f, ...a) => spawnSync(process.execPath, [f, ...a], { cwd: ROOT, stdio: JSONL ? ['ignore', 2, 2] : 'inherit' }).status === 0;
const lan = () => Object.values(os.networkInterfaces()).flat().filter(i => i.family === 'IPv4' && !i.internal).map(i => `http://${i.address}:${cfg.port}`);
const C = {
  async start() {
    if (await health()) return end(true, { text: 'Уже работает: ' + local, url: local }); if (!fs.existsSync(path.join(cfg.data, 'shop.db')) && !node('scripts/setup.js')) return end(false, { text: 'Первый запуск не удался' });
    const phone = rest.includes('--phone'), log = fs.openSync(LOG, 'a'), p = spawn(process.execPath, ['server.js'], { cwd: ROOT, detached: true, windowsHide: true, stdio: ['ignore', log, log], env: { ...process.env, ...(phone ? { HOST: '0.0.0.0' } : {}) } }); p.unref(); fs.writeFileSync(PID, String(p.pid));
    for (let i = 0; i < 40; i++) { if (await health()) return end(true, { text: `Работает: ${local}` + (phone ? `\nС телефона в той же сети: ${lan().join(' ')}` : ''), url: local, pid: p.pid, phone: phone ? lan() : undefined }); await wait(500); } end(false, { text: 'Не отвечает. Смотрите ' + LOG });
  },
  async stop() { let pid = 0; try { pid = +fs.readFileSync(PID, 'utf8'); } catch {} if (!await health()) { fs.rmSync(PID, { force: true }); return end(true, { text: 'Магазин и так остановлен' }); } if (!pid) return end(false, { text: 'Магазин запущен не отсюда: закройте его окно' }); try { process.kill(pid); } catch {} for (let i = 0; i < 20 && await health(); i++) await wait(300); const on = !!await health(); if (!on) fs.rmSync(PID, { force: true }); end(!on, { text: on ? 'Не остановился' : 'Остановлен' }); },
  async status() { const h = await health(); end(true, { version: VERSION, running: !!h, url: local, mode: cfg.live ? 'рабочий' : 'проверочный', data: cfg.data }); },
  async preview() { if (!await health()) return end(false, { text: 'Сначала запустите: node scripts/hub.js start' }); end(true, { desktop: local, phone: lan(), pages: ['/', '/catalog', '/shelves', '/cart', '/admin'].map(p => local + p) }); },
  async doctor() {
    const L = [], add = (name, ok, note = '') => L.push({ name, ok, note }), need = (await import('node:module')).createRequire(import.meta.url), has = m => { try { need.resolve(m); return true; } catch { return false; } };
    add('Node 22 или новее', +process.versions.node.split('.')[0] >= 22, process.version); add('Библиотека снимков (sharp)', has('sharp')); add('Чтение титулов: PP-OCRv6', (await import('../src/ppocr.js')).ready(), 'модели ставит npm run ocr:models; без них работает Tesseract'); add('Запасное чтение: Tesseract', has('tesseract.js'));
    try { fs.writeFileSync(path.join(cfg.data, '.w'), ''); fs.unlinkSync(path.join(cfg.data, '.w')); add('Папка данных доступна для записи', true, cfg.data); } catch { add('Папка данных доступна для записи', false, cfg.data); }
    const s = fs.statfsSync(cfg.data), free = s.bavail * s.bsize / 1e9; add('Свободно на диске больше 5 ГБ', free > 5, free.toFixed(1) + ' ГБ');
    if (fs.existsSync(path.join(cfg.data, 'shop.db'))) { const { migrate, get } = await import('../src/db.js'), bk = await import('../src/backup.js'); migrate(); add('База цела', get('PRAGMA quick_check').quick_check === 'ok'); const m = bk.missingOriginals(); add('Все оригиналы снимков на месте', !m.length, m.length ? `не хватает ${m.length}` : ''); add('Резервные копии', !bk.trouble(), bk.trouble()); } else add('База создана', false, 'npm run setup');
    if (cfg.photopost) add('Папка «Фотопочты» видна', fs.existsSync(cfg.photopost), cfg.photopost); if (cfg.live) { add('Адрес с https', cfg.https); add('Приём карт', !!cfg.freedom.id); add('Письма покупателям', !!cfg.smtp.host); }
    const bad = L.filter(x => !x.ok); end(!bad.length, { text: L.map(x => `${x.ok ? 'да ' : 'НЕТ'}  ${x.name}${x.note ? ` (${x.note})` : ''}`).join('\n'), checks: L });
  },
  test() { const f = rest[0] === 'fast' ? node('--test', 'test/unit.test.js', 'test/i18n.test.js') : rest[0] === 'browser' ? npm('run', 'test:e2e') : rest[0] === 'load' ? npm('run', 'test:load') : npm('test'); end(f, { text: f ? 'Проверки пройдены' : 'Есть ошибки' }); },
  build() { const f = node('scripts/build-windows.js', ...rest); end(f, { text: f ? 'Сборка готова: shop/dist' : 'Сборка не удалась' }); },
  backup() { const f = node('scripts/backup.js', ...rest); end(f, { text: f ? 'Копия готова' : 'Копия не сделана' }); },
  history() { const r = spawnSync('git', ['log', '--oneline', '-15', '--', '.'], { cwd: ROOT, encoding: 'utf8' }); end(r.status === 0, { text: r.stdout || r.stderr, commits: (r.stdout || '').trim().split('\n') }); },
  deploy() { if (!rest.includes('--yes')) return end(false, { text: 'Обновление сервера меняет работающий сайт. Команда для сервера: sudo deploy/update.sh. Чтобы запустить её отсюда, добавьте --yes.' }); if (process.platform === 'win32') return end(false, { text: 'Обновление запускается на сервере с Linux: sudo deploy/update.sh' }); const f = spawnSync('bash', ['deploy/update.sh'], { cwd: ROOT, stdio: JSONL ? ['ignore', 2, 2] : 'inherit' }).status === 0; end(f, { text: f ? 'Обновлено' : 'Обновление отменено, работает прежняя версия' }); },
  rollback() { const a = rest.filter(x => x !== '--yes'); if (!a.length) return end(false, { text: 'Укажите копию базы: node scripts/hub.js rollback shop-….db --yes\n' + fs.readdirSync(path.join(cfg.data, 'backups')).sort().reverse().slice(0, 10).join('\n') }); if (!rest.includes('--yes')) return end(false, { text: 'База вернётся к состоянию копии, новые заказы пропадут из неё. Подтвердите: --yes' }); const f = node('scripts/restore.js', ...a); end(f, { text: f ? 'Возвращено' : 'Не удалось' }); }
};
if (!C[cmd]) end(false, { text: 'Команды: ' + Object.keys(C).join(', ') }); await C[cmd]();
