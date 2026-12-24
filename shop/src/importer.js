/* Приём фотографий книг: одна папка = один экземпляр. Подходит папка «Фотопочты» (Изображения\Фотопочта\<папка>\<снимок>.jpg). Описание: docs/IMPORT.md */
import fs from 'node:fs';
import path from 'node:path';
import { all, get, run, tx, now } from './db.js';
import { clip, slugify, UserError, isbn13 } from './util.js';
import { saveBook, photosOf } from './catalog.js';
import { addPhoto, originalPath, setKind } from './photos.js';
import * as ocr from './ocr.js';
import { sim } from './biblio.js';

export const IMG = /\.(jpe?g|png|webp|tiff?)$/i;
const KINDS = [['front', /^(front|cover|облож|лицо|перед|1[-_ ]?облож)/i], ['spine', /^(spine|кореш)/i], ['back', /^(back|зад|оборот)/i], ['title', /^(title|титул)/i], ['page', /^(page|стр|разворот|дефект|надпис|штамп)/i]];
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
/** Сверяет прочитанное со справочниками магазина: «Атамура» → «Атамұра», если такое издательство уже есть и отличие в букву-две. */
export function refine(g) {
  const near = (tbl, v) => { if (!v || v.length < 5) return null; let best = null, k = .84; for (const x of all(`SELECT name FROM ${tbl}`)) { if (Math.abs(x.name.length - v.length) > 3) continue; const s = sim(x.name, v); if (s > k || s === 1) { k = s; best = x.name; } } return best; };
  for (const [k, t] of [['publisher', 'publishers'], ['author', 'authors']]) { const n = near(t, g[k]); if (n && n !== g[k]) { g[k] = n; g.from[k] += ', написание из справочника'; } } return g;
}
/** Закрывает папку и читает титул и штрихкод. Поля черновика заполняются только пустые. */
export async function finish(itemId, { useOcr = true } = {}) {
  const it = get('SELECT * FROM import_items WHERE id=?', itemId); if (!it) throw new UserError('Папка не найдена', 404);
  let g = {}, error = null; const ph = photosOf(it.book_id);
  if (useOcr) try {
    const rd = p => fs.promises.readFile(originalPath(p)); // штрихкод обычно сзади, текст на титуле
    for (const p of [...ph].sort((a, b) => (b.kind === 'back') - (a.kind === 'back')).slice(0, 12)) { if (p.kind === 'spine') continue; const i = await ocr.barcode(await rd(p)); if (i) { g.isbn = i; g.isbn_from = 'штрихкод'; break; } }
    // Сведения о книге стоят на титуле и на его обороте, поэтому читаем первые страницы, а не один снимок. Обложка: если страниц нет.
    const inner = ph.filter(p => p.kind === 'title').concat(ph.filter(p => p.kind === 'page' || p.kind === 'extra').sort((a, b) => a.pos - b.pos || a.id - b.id)).slice(0, 5), use = inner.length ? inner : ph.filter(p => p.kind === 'front').slice(0, 1);
    if (use.length) { const d = await ocr.describeBook(await Promise.all(use.map(async p => ({ kind: p.kind, buf: await rd(p) })))); if (g.isbn) { d.from.isbn = 'штрихкод'; d.sure.isbn = true; } g = refine({ ...d, ...g }); }
  } catch (e) { error = e instanceof UserError ? e.message : 'Распознать не удалось'; if (!(e instanceof UserError)) console.error('OCR', e); }
  run("UPDATE import_items SET status=CASE WHEN status='published' THEN status ELSE 'draft' END, ocr=?, updated_at=? WHERE id=?", JSON.stringify({ ...g, ...(error ? { error } : {}) }), now(), it.id); review(it.id);
  return g;
}
/** Чего не хватает у съёмки. Пустой список: можно назначать цену. */
export function review(itemId) {
  const it = get('SELECT * FROM import_items WHERE id=?', itemId); if (!it?.book_id) return []; const ph = photosOf(it.book_id), has = k => ph.some(p => p.kind === k), out = [];
  if (!has('front')) out.push('нет обложки'); if (!has('spine')) out.push('нет корешка'); if (!has('title')) out.push('нет титула'); if (!has('back')) out.push('нет задней стороны');
  const bad = all('SELECT name,error FROM import_files WHERE folder=? AND error IS NOT NULL', it.folder); for (const b of bad) out.push(`${b.name}: ${b.error}`);
  if (it.expected && ph.length < it.expected) out.push(`снимков ${ph.length} из ${it.expected}`); const lost = ph.filter(p => !fs.existsSync(originalPath(p))); if (lost.length) out.push(`не найдены оригиналы: ${lost.length}`);
  run('UPDATE import_items SET problems=? WHERE id=?', out.length ? JSON.stringify(out) : null, itemId); return out;
}
/* Папка «Фотопочты» под присмотром. Файл берётся, когда его размер не менялся между двумя просмотрами; книга закрывается, когда в папку три минуты ничего не приходит.
   Сами файлы не трогаем: не переименовываем, не удаляем. Папка .incoming (недокачанное) пропускается. */
const seen = new Map(); let scanning = false; export const QUIET = 180e3;
export async function scanPhotopost(root, { quiet = QUIET, useOcr = true } = {}) {
  const out = { photos: 0, dups: 0, errors: [], books: 0, waiting: 0 }; if (scanning || !fs.existsSync(root)) return out; scanning = true;
  try {
    for (const d of fs.readdirSync(root, { withFileTypes: true })) {
      if (!d.isDirectory() || d.name.startsWith('.')) continue; const dir = path.join(root, d.name), folder = clip(d.name, 120); let last = 0, item = null, fresh = false;
      for (const f of fs.readdirSync(dir).filter(f => IMG.test(f)).sort((a, b) => a.localeCompare(b, 'ru', { numeric: true }))) {
        const full = path.join(dir, f), s = fs.statSync(full), m = Math.round(s.mtimeMs), was = get('SELECT * FROM import_files WHERE folder=? AND name=?', folder, f); last = Math.max(last, m); if (was && was.size === s.size && was.mtime === m) continue;
        const k = full + '|' + s.size + '|' + m; if (seen.get(full) !== k) { seen.set(full, k); out.waiting++; fresh = true; continue; } let r = {}, err = null;
        try { r = await receive(folder, f, await fs.promises.readFile(full)); item = r.item; r.dup ? out.dups++ : out.photos++; } catch (e) { if (!(e instanceof UserError)) throw e; err = e.message; out.errors.push(`${folder}/${f}: ${err}`); item = itemFor(folder).id; }
        run('INSERT OR REPLACE INTO import_files VALUES(?,?,?,?,?,?,?,?)', folder, f, s.size, m, null, r.id ?? null, err, now()); seen.delete(full);
      }
      const it = get("SELECT * FROM import_items WHERE folder=? AND status='receiving' AND book_id IS NOT NULL", folder); if (it && !fresh && now() - Math.max(it.updated_at, Math.min(last, now())) > quiet) { await finish(it.id, { useOcr }); out.books++; } else if (item) review(item);
    }
  } finally { scanning = false; }
  return out;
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
