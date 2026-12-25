/* Чтение титульного листа и штрихкода на своём компьютере: PP-OCRv6 (ppocr.js) или запасной Tesseract и ZXing работают внутри Node, снимки никуда не отправляются.
   Результат: только подсказки для черновика. Ничего не публикуется без владельца. */
import { createRequire } from 'node:module';
import path from 'node:path';
import sharp from 'sharp';
import { cfg } from './config.js';
import { isbn13, clip, UserError } from './util.js';
import { fork } from 'node:child_process';
import * as pp from './ppocr.js';
import { describe } from './biblio.js';

const require = createRequire(import.meta.url);
let worker;
async function getWorker() {
  if (worker) return worker;
  return worker = (async () => {
    let T; try { T = await import('tesseract.js'); } catch { throw new UserError('Распознавание не установлено: выполните npm install'); }
    const fs = await import('node:fs'), zlib = await import('node:zlib'), dir = path.join(cfg.data, 'tessdata'); fs.mkdirSync(dir, { recursive: true });
    for (const l of ['rus', 'kaz', 'eng']) { const to = path.join(dir, l + '.traineddata'); if (!fs.existsSync(to)) { const base = path.dirname(require.resolve(`@tesseract.js-data/${l}/package.json`)); const src = ['4.0.0_best_int', '4.0.0'].map(v => path.join(base, v, l + '.traineddata.gz')).find(f => fs.existsSync(f)); fs.writeFileSync(to, zlib.gunzipSync(fs.readFileSync(src))); } }
    return (T.createWorker || T.default.createWorker)(['rus', 'kaz', 'eng'], 1, { langPath: dir, cachePath: dir, gzip: false, cacheMethod: 'none' });
  })().catch(e => { worker = null; throw e; });
}
export async function closeOcr() { kid?.kill(); kid = null; if (worker) { await (await worker).terminate(); worker = null; } }

export async function barcode(buf) {
  const { readBarcodes } = await import('zxing-wasm/reader');
  for (const size of [1600, 2600]) {
    const { data, info } = await sharp(buf).rotate().resize({ width: size, height: size, fit: 'inside', withoutEnlargement: true }).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
    const r = await readBarcodes({ data: new Uint8ClampedArray(data), width: info.width, height: info.height, colorSpace: 'srgb' }, { formats: ['EAN13'], tryHarder: true, maxNumberOfSymbols: 4 });
    for (const b of r) { const i = isbn13(b.text); if (i) return i; } if (Math.max(info.width, info.height) < size) break;
  }
  return null;
}
export async function readText(buf) {
  const img = await sharp(buf).rotate().resize({ width: 1700, withoutEnlargement: false }).grayscale().normalise().sharpen().png().toBuffer();
  const { data } = await (await getWorker()).recognize(img, { rotateAuto: true }, { blocks: true, text: true }), lines = [];
  for (const b of data.blocks || []) for (const p of b.paragraphs) for (const l of p.lines) { const t = l.text.trim().replace(/\s+/g, ' '); if (t && l.confidence > 45 && /\p{L}{2}|\d{4}/u.test(t)) lines.push({ t, h: l.bbox.y1 - l.bbox.y0, y: l.bbox.y0, conf: Math.round(l.confidence) }); }
  return { text: data.text, lines };
}

let kid = null, idle, seq = 0; const wait = new Map();
/** Чтение идёт в соседнем процессе: он не тормозит сайт и через две минуты без работы закрывается, отдавая память. */
function readAside(buf) {
  if (!kid) { const k = kid = fork(new URL('./ppocr-child.js', import.meta.url), { serialization: 'advanced', execArgv: ['--disable-warning=ExperimentalWarning'] }); k.on('message', m => { const w = wait.get(m.id); wait.delete(m.id); if (w) m.error ? w.no(new Error(m.error)) : w.ok(m.lines); }); const end = () => { if (kid === k) kid = null; for (const [i, w] of wait) if (w.k === k) { wait.delete(i); w.no(new Error('чтение прервалось')); } }; k.on('exit', end); k.on('error', end); }
  clearTimeout(idle); idle = setTimeout(stopAside, 120e3); idle.unref(); const id = ++seq, k = kid; return new Promise((ok, no) => { wait.set(id, { ok, no, k }); k.send({ id, buf }, e => { if (e) { wait.delete(id); no(e); } }); });
}
const stopAside = () => { if (wait.size) { idle = setTimeout(stopAside, 120e3); idle.unref(); return; } kid?.disconnect(); kid = null; };
/** Читает страницы книги по одной и собирает сведения. pages: [{kind, buf}], buf может быть функцией. Как только найдена карточка с оборота титула и название подтвердилось титулом, дальше не читаем. */
export async function describeBook(pages) {
  let fast = pp.ready(); const out = []; let d = {}; for (const p of pages) { const buf = typeof p.buf === 'function' ? await p.buf() : p.buf; let l; if (fast) try { l = await readAside(buf); } catch (e) { console.error('PP-OCRv6 не запустился, читаем Tesseract:', e.message); fast = false; } out.push({ kind: p.kind, lines: l || (await readText(buf)).lines }); d = describe(out); if (out.length > 1 && d.title && d.publisher && d.year && d.pages && (d.isbn || d.year < 1990)) break; } return { ...d, read: out.length, engine: fast ? 'PP-OCRv6' : 'Tesseract' };
}
/** Для старых проверок: разбор одного титула. */
export const guess = ({ lines }) => { const g = describe([{ kind: 'title', lines: lines.map(l => ({ x: 0, w: 100, ...l })) }]); return Object.fromEntries(['title', 'author', 'publisher', 'year', 'isbn', 'city'].filter(k => g[k]).map(k => [k, g[k]])); };
/** Поиск по ISBN в открытом каталоге Open Library. Наружу уходит только номер ISBN, и только по кнопке владельца. */
export async function lookupIsbn(isbn, f = fetch) {
  const i = isbn13(isbn); if (!i) throw new UserError('ISBN не проходит проверку'); let r;
  try { r = await f(`https://openlibrary.org/api/books?bibkeys=ISBN:${i}&format=json&jscmd=data`, { signal: AbortSignal.timeout(8000) }); if (!r.ok) throw 0; r = await r.json(); } catch { throw new UserError('Каталог Open Library не ответил', 502); }
  const b = r['ISBN:' + i]; if (!b) return null; const y = /\d{4}/.exec(b.publish_date || '');
  return { title: clip([b.title, b.subtitle].filter(Boolean).join('. '), 300), author: (b.authors || []).map(a => a.name).join(', '), publisher: b.publishers?.[0]?.name || '', year: y ? +y[0] : undefined, pages: b.number_of_pages || undefined };
}
