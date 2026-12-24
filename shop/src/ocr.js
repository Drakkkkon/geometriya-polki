/* Чтение титульного листа и штрихкода на своём компьютере: Tesseract и ZXing работают внутри Node, снимки никуда не отправляются.
   Результат: только подсказки для черновика. Ничего не публикуется без владельца. */
import { createRequire } from 'node:module';
import path from 'node:path';
import sharp from 'sharp';
import { cfg } from './config.js';
import { isbn13, clip, UserError } from './util.js';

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
export async function closeOcr() { if (worker) { await (await worker).terminate(); worker = null; } }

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

const PUB = /(издательств|изд-во|баспа|пресс\b|«?наука»?|мысль|эксмо|\bаст\b|жазушы|жалын|атам[ұу]ра|рауан|молодая гвардия|художественная литература|детская литература|советский писатель|просвещение|мектеп|казгослитиздат|правда|известия|азбука|вече|радуга|прогресс)/iu;
const CITY = /^(москва|ленинград|санкт-петербург|алма-?ата|алматы|астана|киев|минск|ташкент|новосибирск|м\.|л\.|спб)[\s.,•—-]*/iu;
const NAME = /^((\p{Lu}\.\s?){1,2}\s?\p{Lu}[\p{L}-]{2,}|\p{Lu}[\p{L}-]{2,}\s+(\p{Lu}\.\s?){1,2}|\p{Lu}[\p{L}]{2,}\s+(\p{Lu}\.\s?){1,2}\p{Lu}[\p{L}-]{2,}|\p{Lu}\p{Ll}{2,}\s+\p{Lu}[\p{L}]{2,}(\s+\p{Lu}[\p{L}]{2,})?|\p{Lu}{3,}\s+\p{Lu}{3,})$/u;
// Служебные строки титула: это не название
const SERVICE = /^(издание|исправлен|дополнен|составил|составитель|перевод|пер\.|художник|оформление|под (общей )?редакцией|редактор|серия|библиотека|академия наук|институт|министерство|рекомендовано|для (младшего|среднего|старшего)|повесть|повести|роман|романы|рассказы|стихи|очерки|новеллы|том\s|книга\s(первая|вторая|третья|\d))/iu;
/** Из строк титула выбирает подсказки. Чего не видно уверенно, того в ответе нет. */
export function guess({ text, lines }) {
  const g = {}, L = lines.map(l => ({ ...l, t: l.t.replace(/[|_~^=<>{}\[\]\\]/g, '').replace(/^[^\p{L}\d«"(]+/u, '').trim() })).filter(l => l.t.length > 1);
  const isbn = /ISBN[^\dXХ]{0,6}([\dXХ][\dXХ\s–—-]{8,20}[\dXХ])/iu.exec(text); if (isbn) { const i = isbn13(isbn[1].replace(/Х/g, 'X')); if (i) g.isbn = i; }
  // Год: не из промежутка «1918—1920» и не из скобок, это обычно часть названия
  const max = new Date().getFullYear() + 1, clean = text.replace(/\d{4}\s*[-–—]\s*\d{2,4}/g, ' ').replace(/\([^)]*\)/g, ' '), ys = [...clean.matchAll(/(?<!\d)(1[5-9]\d\d|20\d\d)(?!\d)/g)].map(m => +m[1]).filter(y => y >= 1700 && y <= max); if (ys.length) g.year = ys.at(-1);
  const body = L.filter(l => !PUB.test(l.t) && !CITY.test(l.t) && !/^\W*\d{4}\W*г?\.?$/u.test(l.t) && !/ISBN/i.test(l.t) && !SERVICE.test(l.t));
  const pub = L.find(l => PUB.test(l.t)); if (pub) g.publisher = pub.t.replace(/^(издательство|изд-во)\s*/iu, '').replace(/[«»"]/g, '').replace(/[,.\s]*\d{4}.*$/, '').trim();
  const good = body.filter(l => l.conf > 60 && (l.t.match(/\p{L}/gu) || []).length > l.t.replace(/\s/g, '').length * .7), top = Math.max(0, ...good.map(l => l.h)), au = good.find(l => NAME.test(l.t) && (l.h < top || good.some(o => o !== l && o.h >= l.h * .8))); if (au) g.author = au.t;
  // Название: самые крупные строки, стоящие подряд
  const rest = good.filter(l => l !== au), t2 = Math.max(0, ...rest.map(l => l.h)), k = rest.findIndex(l => l.h === t2); if (k >= 0) { let a = k, b = k; while (a > 0 && rest[a - 1].h >= t2 * .55) a--; while (b < rest.length - 1 && rest[b + 1].h >= t2 * .55) b++; g.title = clip(rest.slice(a, b + 1).slice(0, 5).map(l => l.t).join(' '), 300); }
  return g;
}
/** Поиск по ISBN в открытом каталоге Open Library. Наружу уходит только номер ISBN, и только по кнопке владельца. */
export async function lookupIsbn(isbn, f = fetch) {
  const i = isbn13(isbn); if (!i) throw new UserError('ISBN не проходит проверку'); let r;
  try { r = await f(`https://openlibrary.org/api/books?bibkeys=ISBN:${i}&format=json&jscmd=data`, { signal: AbortSignal.timeout(8000) }); if (!r.ok) throw 0; r = await r.json(); } catch { throw new UserError('Каталог Open Library не ответил', 502); }
  const b = r['ISBN:' + i]; if (!b) return null; const y = /\d{4}/.exec(b.publish_date || '');
  return { title: clip([b.title, b.subtitle].filter(Boolean).join('. '), 300), author: (b.authors || []).map(a => a.name).join(', '), publisher: b.publishers?.[0]?.name || '', year: y ? +y[0] : undefined, pages: b.number_of_pages || undefined };
}
