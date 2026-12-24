import fs from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';
import { cfg } from './config.js';
import { all, get, run, tx } from './db.js';
import { sha256, token, UserError } from './util.js';

sharp.concurrency(2); sharp.cache({ memory: 64 });
export const MAX_FILE = 40e6;
const FORMATS = { jpeg: 'jpg', png: 'png', webp: 'webp', tiff: 'tif' };
export const WIDTHS = [200, 400, 800, 1600];

/** JPEG обязан кончаться меткой FF D9 (после неё у некоторых камер бывают нули). Оборванная передача её не имеет. */
export function whole(buf) { if (buf.length < 4 || buf[0] !== 0xff || buf[1] !== 0xd8) return buf.length > 0; let i = buf.length; while (i > 2 && buf[i - 1] === 0) i--; return buf[i - 2] === 0xff && buf[i - 1] === 0xd9 || buf.subarray(-65536).includes(Buffer.from([0xff, 0xd9])); }
/** Проверяет файл по содержимому, а не по имени, и готовит лёгкие копии. Оригинал остаётся нетронутым вне папки сайта. */
export async function process(buf, kind, same) {
  let meta; if (!whole(buf)) throw new UserError('Фотография загрузилась не полностью');
  try { meta = await sharp(buf, { limitInputPixels: 120e6, failOn: 'error' }).metadata(); } catch { throw new UserError('Файл не похож на фотографию'); }
  if (!FORMATS[meta.format] || (meta.pages || 1) > 1) throw new UserError('Подходят фотографии JPG, PNG, WebP и TIFF');
  const turned = (meta.orientation || 1) >= 5, w = turned ? meta.height : meta.width, h = turned ? meta.width : meta.height;
  if (Math.min(w, h) < 6 || Math.max(w, h) < 40) throw new UserError('Фотография слишком маленькая');
  const key = same || sha256(token(24)).slice(0, 20), dir = path.join(cfg.data, 'media', key.slice(0, 2)); await fs.promises.mkdir(dir, { recursive: true });
  const base = sharp(buf, { limitInputPixels: 120e6 }).rotate().toColourspace('srgb'), out = [];
  if (kind === 'spine') { for (const s of [360, 800]) out.push(base.clone().resize({ height: s, withoutEnlargement: true }).webp({ quality: 78 }).toFile(path.join(dir, `${key}-${s}.webp`))); }
  else {
    for (const s of WIDTHS) if (s <= w || s === 200) out.push(base.clone().resize({ width: s, withoutEnlargement: true }).webp({ quality: s > 400 ? 80 : 76 }).toFile(path.join(dir, `${key}-${s}.webp`)));
    if (w > 200 && !WIDTHS.includes(w) && w < 1600) out.push(base.clone().webp({ quality: 80 }).toFile(path.join(dir, `${key}-${w}.webp`)));
    out.push(base.clone().resize({ width: 800, withoutEnlargement: true }).flatten({ background: '#fff' }).jpeg({ quality: 80, mozjpeg: true }).toFile(path.join(dir, `${key}-800.jpg`)));
  }
  const done = await Promise.allSettled(out);
  if (done.some(r => r.status === 'rejected')) { for (const f of await fs.promises.readdir(dir)) if (f.startsWith(key + '-')) await fs.promises.rm(path.join(dir, f), { force: true }); throw new UserError('Фотография повреждена или загрузилась не полностью'); }
  const px = await base.clone().resize(1, 1, { fit: 'fill' }).removeAlpha().raw().toBuffer();
  return { key, w, h, ext: FORMATS[meta.format], sha: sha256(buf), color: '#' + [...px.subarray(0, 3)].map(x => x.toString(16).padStart(2, '0')).join('') };
}
/** Какие ширины есть у снимка на диске. */
export const widthsOf = w => { const r = WIDTHS.filter(s => s <= w || s === 200); if (w > 200 && !WIDTHS.includes(w) && w < 1600) r.push(w); return r.sort((a, b) => a - b); };
export const url = (key, s, ext = 'webp') => `/media/${key.slice(0, 2)}/${key}-${s}.${ext}`;
export const srcset = (key, w) => widthsOf(w).map(s => `${url(key, s)} ${Math.min(s, w)}w`).join(', ');

export async function addPhoto(bookId, buf, { kind = 'extra', vol = 1, pos = 0, name = '' } = {}) {
  if (buf.length > MAX_FILE) throw new UserError('Файл больше 40 МБ', 413);
  if (/\.(cr2|cr3|crw|nef|arw|dng|heic|heif)$/i.test(name)) throw new UserError('Снимки RAW и HEIC не принимаются: включите на камере JPEG'); const b = get('SELECT id, sku FROM books WHERE id=?', bookId); if (!b) throw new UserError('Книга не найдена', 404);
  const dup = get('SELECT id FROM photos WHERE book_id=? AND sha=?', bookId, sha256(buf)); if (dup) return { id: dup.id, dup: true };
  const p = await process(buf, kind), rel = path.join(b.sku, `${kind}-${vol}-${p.sha.slice(0, 10)}.${p.ext}`), full = path.join(cfg.data, 'originals', rel);
  await fs.promises.mkdir(path.dirname(full), { recursive: true }); await fs.promises.writeFile(full, buf);
  const id = Number(run('INSERT INTO photos(book_id,kind,vol,pos,key,w,h,original,sha) VALUES(?,?,?,?,?,?,?,?,?)', bookId, kind, vol, pos, p.key, p.w, p.h, rel.replaceAll('\\', '/'), p.sha).lastInsertRowid);
  if (kind === 'spine' || kind === 'front') run("UPDATE books SET color=? WHERE id=? AND (color IS NULL OR ?='spine')", p.color, bookId, kind);
  syncBook(bookId); return { id, key: p.key };
}
/** Обложка и корешок хранятся и в книге: каталогу не нужен лишний запрос. */
export function syncBook(id) {
  const pick = k => get('SELECT key FROM photos WHERE book_id=? AND kind=? ORDER BY vol,pos,id LIMIT 1', id, k)?.key ?? null;
  run('UPDATE books SET cover=?, spine=? WHERE id=?', pick('front'), pick('spine'), id);
}
export async function setKind(photoId, kind, vol) {
  const p = get('SELECT * FROM photos WHERE id=?', photoId); if (!p) throw new UserError('Снимок не найден', 404);
  if ((p.kind === 'spine') !== (kind === 'spine')) { // у корешка другие размеры копий: готовим заново из оригинала
    const n = await process(await fs.promises.readFile(path.join(cfg.data, 'originals', p.original)), kind); run('UPDATE photos SET key=?,w=?,h=? WHERE id=?', n.key, n.w, n.h, photoId); dropFiles(p.key);
  }
  tx(() => { run('UPDATE photos SET kind=?, vol=? WHERE id=?', kind, vol || p.vol, photoId); syncBook(p.book_id); }); return p.book_id;
}
export function makeMain(photoId) {
  const p = get('SELECT * FROM photos WHERE id=?', photoId); if (!p) return;
  tx(() => { run("UPDATE photos SET pos=pos+1 WHERE book_id=? AND kind=?", p.book_id, p.kind); run('UPDATE photos SET pos=0 WHERE id=?', photoId); syncBook(p.book_id); });
}
/** Убирает снимок с сайта. Оригинал на диске остаётся. */
export function removePhoto(photoId) { const p = get('SELECT * FROM photos WHERE id=?', photoId); if (!p) return; run('DELETE FROM photos WHERE id=?', photoId); syncBook(p.book_id); dropFiles(p.key); return p.book_id; }
function dropFiles(key) { if (get('SELECT 1 FROM photos WHERE key=?', key)) return; const d = path.join(cfg.data, 'media', key.slice(0, 2)); try { for (const f of fs.readdirSync(d)) if (f.startsWith(key + '-')) fs.unlinkSync(path.join(d, f)); } catch {} }
export const originalPath = p => path.join(cfg.data, 'originals', p.original);

/** Лёгкие копии можно в любой момент сделать заново из оригиналов: после восстановления на новом компьютере. */
export async function rebuildMedia(say = () => {}) {
  const L = all('SELECT * FROM photos'), r = { made: 0, ok: 0, lost: [], broken: [] };
  for (const p of L) {
    const dir = path.join(cfg.data, 'media', p.key.slice(0, 2)); let have = []; try { have = (await fs.promises.readdir(dir)).filter(f => f.startsWith(p.key + '-')); } catch {}
    if (have.length) { r.ok++; continue; } let buf; try { buf = await fs.promises.readFile(originalPath(p)); } catch { r.lost.push(p.original); continue; }
    if (sha256(buf) !== p.sha) { r.broken.push(p.original); continue; } await process(buf, p.kind, p.key); if (++r.made % 100 === 0) say(r.made, L.length);
  }
  return r;
}
