/* Приём фотографий книг: одна папка = один экземпляр. Подходит папка «Фотопочты» (Изображения\Фотопочта\<папка>\<снимок>.jpg). Описание: docs/IMPORT.md */
import fs from 'node:fs';
import path from 'node:path';
import { all, get, run, tx, now } from './db.js';
import { clip, slugify, UserError, isbn13 } from './util.js';
import { saveBook, photosOf } from './catalog.js';
import { addPhoto, originalPath, setKind } from './photos.js';
import * as ocr from './ocr.js';

export const IMG = /\.(jpe?g|png|webp|tiff?)$/i;
const KINDS = [['front', /^(front|cover|облож|лицо|перед|1[-_ ]?облож)/i], ['spine', /^(spine|кореш)/i], ['back', /^(back|зад|оборот)/i], ['title', /^(title|титул)/i]];
/** Роль снимка по имени файла. Без понятного имени: первый снимок становится обложкой, остальные ждут выбора владельца. */
export function kindOf(name, order) { for (const [k, re] of KINDS) if (re.test(name)) return k; return order === 0 ? 'front' : 'extra'; }
/** «15217», «15217 Абай», «15217_2» → 15217. Папка без номера получает временный номер. */
export function skuOf(folder) { const m = /^\s*№?\s*(\d{2,9})(?!\d)/.exec(folder); return m ? m[1] : null; }

/** Находит или создаёт черновик под папку. У опубликованной книги с тем же номером снимки добавляются к ней. */
export function itemFor(folder) {
  folder = clip(folder, 120).replace(/[\\/]+/g, ' '); if (!folder) throw new UserError('Нет имени папки');
  return tx(() => {
    let it = get('SELECT * FROM import_items WHERE folder=?', folder); if (it?.book_id) return it;
    const sku = skuOf(folder); let b = sku && get('SELECT id FROM books WHERE sku=?', sku);
    if (!b) { let s = sku || 'Н-' + slugify(folder, 24), i = 1; const s0 = s; while (get('SELECT 1 FROM books WHERE sku=?', s)) s = s0 + '-' + ++i; b = { id: saveBook(null, { sku: s, title: 'Без названия, папка ' + folder, status: 'draft', stock: 1 }) }; }
    if (it) run("UPDATE import_items SET book_id=?, status='receiving', updated_at=? WHERE id=?", b.id, now(), it.id); else run("INSERT INTO import_items(folder,sku,book_id,status,created_at,updated_at) VALUES(?,?,?,'receiving',?,?)", folder, sku, b.id, now(), now());
    return get('SELECT * FROM import_items WHERE folder=?', folder);
  });
}
export async function receive(folder, name, buf) {
  const it = itemFor(folder), have = photosOf(it.book_id), k = kindOf(name, have.length ? 1 : 0);
  const kind = k === 'front' && have.some(p => p.kind === 'front') ? 'extra' : k, n = /\d+/.exec(name.replace(/\.\w+$/, ''));
  const r = await addPhoto(it.book_id, buf, { kind, pos: have.length + (n ? 0 : 0), name }); run('UPDATE import_items SET updated_at=? WHERE id=?', now(), it.id);
  return { ...r, kind, book: it.book_id, item: it.id };
}
/** Закрывает папку и читает титул и штрихкод. Поля черновика заполняются только пустые. */
export async function finish(itemId, { useOcr = true } = {}) {
  const it = get('SELECT * FROM import_items WHERE id=?', itemId); if (!it) throw new UserError('Папка не найдена', 404);
  let g = {}, error = null; const ph = photosOf(it.book_id);
  if (useOcr) try {
    const rd = p => fs.promises.readFile(originalPath(p)); // штрихкод обычно сзади, текст на титуле
    for (const p of [...ph].sort((a, b) => (b.kind === 'back') - (a.kind === 'back')).slice(0, 12)) { if (p.kind === 'spine') continue; const i = await ocr.barcode(await rd(p)); if (i) { g.isbn = i; g.isbn_from = 'штрихкод'; break; } }
    const title = ph.find(p => p.kind === 'title') || ph.find(p => p.kind === 'extra' || p.kind === 'page') || ph.find(p => p.kind === 'front'); if (title) g = { ...ocr.guess(await ocr.readText(await rd(title))), ...g };
  } catch (e) { error = e instanceof UserError ? e.message : 'Распознать не удалось'; if (!(e instanceof UserError)) console.error('OCR', e); }
  run("UPDATE import_items SET status=CASE WHEN status='published' THEN status ELSE 'draft' END, ocr=?, updated_at=? WHERE id=?", JSON.stringify({ ...g, ...(error ? { error } : {}) }), now(), it.id);
  return g;
}
/** Папка с диска: каждая вложенная папка становится книгой. Повторный запуск не создаёт дублей. */
export async function importTree(root, { useOcr = true, log = () => {} } = {}) {
  const out = { books: 0, photos: 0, dups: 0, errors: [] }, dirs = fs.readdirSync(root, { withFileTypes: true }).filter(d => d.isDirectory() && !d.name.startsWith('.'));
  for (const d of dirs) {
    const files = fs.readdirSync(path.join(root, d.name)).filter(f => IMG.test(f)).sort((a, b) => a.localeCompare(b, 'ru', { numeric: true })); if (!files.length) continue; let item;
    for (const f of files) try { const r = await receive(d.name, f, await fs.promises.readFile(path.join(root, d.name, f))); item = r.item; r.dup ? out.dups++ : out.photos++; } catch (e) { out.errors.push(`${d.name}/${f}: ${e.message}`); }
    if (item) { await finish(item, { useOcr }); out.books++; log(`${out.books}/${dirs.length} ${d.name}: ${files.length} снимков`); }
  }
  return out;
}
