/* Съёмочный день целиком: настоящий протокол «Фотопочты» (код из приложения для iPad), настоящий приёмник для Windows, настоящий магазин.
   PP_CLIENT=клиент PP_HEADLESS=headless.exe node test/photopost.js [книг] [снимков на книгу]
   По дороге: обрывы связи, повторы, перезапуск приёмника и магазина. В конце сверяется каждый снимок. */
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import crypto from 'node:crypto'; import { spawn, execFile } from 'node:child_process'; import { promisify } from 'node:util';
import { DatabaseSync } from 'node:sqlite'; import sharp from 'sharp'; import { boot, Client, ROOT } from './helpers.js';
const run = promisify(execFile), NB = +(process.argv[2] || 50), NP = +(process.argv[3] || 20), CODE = 'ABCD-EFGH-JKLM', { PP_CLIENT, PP_HEADLESS } = process.env, sha = b => crypto.createHash('sha256').update(b).digest('hex');
const T = fs.mkdtempSync(path.join(os.tmpdir(), 'gp-pp-')), IN = path.join(T, 'Снимки'), B3 = path.join(ROOT, '../books3d'), say = (...a) => console.log(((Date.now() - t0) / 1000).toFixed(0) + ' с', ...a); let t0 = Date.now(), port, rx;
async function receiver() { rx = spawn(...(process.platform === 'win32' ? [PP_HEADLESS, [IN, CODE]] : ['mono', [PP_HEADLESS, IN, CODE]])); port = await new Promise(r => { let o = ''; rx.stdout.on('data', d => { o += d; const m = /PORT (\d+)/.exec(o); if (m) r(m[1]); }); }); rx.stdout.resume(); }
const stopRx = () => new Promise(r => { rx.once('exit', r); rx.stdin.write('\n'); });
const send = async (f, folder, name, cut = -1) => (await run(PP_CLIENT, [port, CODE, folder, name, f, String(cut)]).catch(e => ({ stdout: e.stdout }))).stdout.trim();
// Снимки размером с кадр камеры (3888×2592) из настоящих страниц и обложек; одинаковых файлов нет: в каждый вписан свой комментарий JPEG.
const pages = fs.readdirSync(path.join(B3, 'pages')).filter(f => f.endsWith('-1.webp')).map(f => f.slice(0, -7)).filter(s => fs.existsSync(path.join(B3, 'pages', s + '-2.webp'))).slice(0, NB), base = [];
const grain = await sharp({ create: { width: 2592, height: 3888, channels: 3, noise: { type: 'gaussian', mean: 128, sigma: 14 } } }).png({ compressionLevel: 1 }).toBuffer(); // зерно матрицы: без него кадр сжимается слишком хорошо
const big = async f => sharp(await sharp(f).resize({ width: 2592, height: 3888, fit: 'contain', background: '#777' }).toBuffer()).composite([{ input: grain, blend: 'soft-light' }]).jpeg({ quality: 88 }).toBuffer();
const tagged = (b, t) => { const c = Buffer.from(t); return Buffer.concat([b.subarray(0, 2), Buffer.from([0xff, 0xfe, (c.length + 2) >> 8, (c.length + 2) & 255]), c, b.subarray(2)]); };
for (const s of pages) { const l = []; for (const n of [1, 2]) l.push(await big(path.join(B3, 'pages', `${s}-${n}.webp`))); base.push([s, l]); }
await receiver(); const S = await boot({ PHOTOPOST_DIR: IN, PHOTOPOST_QUIET: '20', OCR_MODELS: process.env.OCR_MODELS || '' }), want = new Map(), src = path.join(T, 'кадр.jpg'); let bytes = 0, breaks = 0, again = 0; t0 = Date.now(); say('приём пошёл');
for (let b = 0; b < NB; b++) {
  const [sku, l] = base[b % base.length], folder = `Книга ${String(b + 1).padStart(3, '0')}`;
  for (let i = 0; i < NP; i++) {
    const n = b * NP + i, name = `IMG_${String(n + 1).padStart(4, '0')}.JPG`, d = tagged(l[i % l.length], `кадр ${n}`); fs.writeFileSync(src, d); want.set(folder + '/' + name, sha(d)); bytes += d.length;
    if (n % 41 === 7) { const r = await send(src, folder, name, Math.floor(d.length * .6)); if (r !== 'file -1') throw new Error('обрыв не сработал: ' + r); breaks++; }
    const r = await send(src, folder, name); if (r !== 'file 4') throw new Error(`${folder}/${name}: ${r}`); if (n % 53 === 9) { const q = await send(src, folder, name); if (q !== 'file 1') throw new Error('повтор: ' + q); again++; }
  }
  if (b === Math.floor(NB / 3)) { await stopRx(); await receiver(); say('приёмник перезапущен'); } if (b === Math.floor(NB / 2)) { await S.stop(); await S.restart(); say('магазин перезапущен'); } if (b % 10 === 9) say(`передано книг ${b + 1}`);
}
const sent = (Date.now() - t0) / 1000; say(`всё передано, ${(bytes / 1e6).toFixed(0)} МБ`); const q = s => { const d = new DatabaseSync(path.join(S.dir, 'shop.db')); d.exec('PRAGMA busy_timeout=5000'); try { return d.prepare(s).all(); } finally { d.close(); } };
let last = ''; for (;;) { const r = q("SELECT status, count(*) n FROM import_items GROUP BY status"), k = JSON.stringify(r), ph = q('SELECT count(*) n FROM photos')[0].n; if (k + ph !== last) { last = k + ph; } if (ph >= want.size && !r.some(x => ['receiving', 'recognizing'].includes(x.status))) break; if (Date.now() - t0 > 5400e3) { say('не дождались', k, ph); break; } await new Promise(r => setTimeout(r, 2000)); }
const total = (Date.now() - t0) / 1000, ph = q('SELECT p.sha, i.folder FROM photos p JOIN import_items i ON i.book_id=p.book_id'), have = new Set(ph.map(p => p.folder + '|' + p.sha)); let lost = 0, spoiled = 0;
for (const [k, h] of want) { if (!have.has(k.split('/')[0] + '|' + h)) lost++; if (sha(fs.readFileSync(path.join(IN, k))) !== h) spoiled++; }
const st = q('SELECT b.status, count(*) n FROM books b GROUP BY b.status'), prob = q('SELECT problems, count(*) n FROM import_items GROUP BY problems'), g = q('SELECT folder, ocr FROM import_items ORDER BY id');
const out = { книг: NB, снимков: want.size, МБ: Math.round(bytes / 1e6), обрывов: breaks, повторов: again, 'передача, с': +sent.toFixed(), 'до готовых черновиков, с': +total.toFixed(), 'в магазине снимков': ph.length, потеряно: lost, 'исходники изменены': spoiled, книги: st, замечания: prob };
console.log(JSON.stringify(out, null, 1)); fs.mkdirSync(path.join(ROOT, 'test/out'), { recursive: true }); fs.writeFileSync(path.join(ROOT, 'test/out/photopost.json'), JSON.stringify({ ...out, прочитано: g.map(x => ({ папка: x.folder, ...JSON.parse(x.ocr || '{}') })) }, null, 1));
await stopRx(); await S.stop(); fs.rmSync(T, { recursive: true, force: true }); fs.rmSync(S.dir, { recursive: true, force: true }); process.exit(lost || spoiled || ph.length !== want.size ? 1 : 0);
