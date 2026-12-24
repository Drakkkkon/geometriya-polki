import { all, get, run, tx, now, who } from './db.js';
import { slugify, norm, altText, altQuery, isbn13, clip, UserError } from './util.js';
import { addCopies, setCount } from './stock.js';

export const CONDS = ['Отличное', 'Очень хорошее', 'Хорошее', 'Удовлетворительное'];
export const LANGS = { ru: 'русский', kk: 'казахский', en: 'английский', de: 'немецкий', fr: 'французский', tr: 'турецкий', multi: 'несколько языков', other: 'другой' };
export const BINDING = { hard: 'твёрдый', soft: 'мягкий' };

// ---------- справочники ----------
export function ensure(table, name) {
  const n = clip(name, 200).replace(/\s+/g, ' '); if (!n) return null;
  if (!['authors', 'publishers'].includes(table)) throw new Error('ensure');
  const r = get(`SELECT id FROM ${table} WHERE name=?`, n); if (r) return r.id;
  let slug = slugify(n), i = 1; while (get(`SELECT 1 FROM ${table} WHERE slug=?`, slug)) slug = slugify(n) + '-' + ++i;
  return Number(run(`INSERT INTO ${table}(slug,name) VALUES(?,?)`, slug, n).lastInsertRowid);
}

export function reindex(id) {
  const b = get('SELECT b.*, p.name pub FROM books b LEFT JOIN publishers p ON p.id=b.publisher_id WHERE b.id=?', id);
  run('DELETE FROM books_fts WHERE rowid=?', id); if (!b) return;
  run('INSERT INTO books_fts(rowid,title,author,publisher,codes,descr,alt) VALUES(?,?,?,?,?,?,?)', id, norm(b.title), norm(b.author_text), norm(b.pub), [b.sku, b.isbn].filter(Boolean).join(' '), norm(b.descr), altText([b.title, b.author_text, b.pub].filter(Boolean).join(' ')));
}
/** После обновления базы поисковый указатель может быть пустым: собираем заново. */
export function ensureIndex() { const n = get('SELECT count(*) n FROM books').n, m = get('SELECT count(*) n FROM books_fts').n; if (n === m) return 0; for (const l = all('SELECT id FROM books'); l.length;) { const part = l.splice(0, 2000); tx(() => part.forEach(b => reindex(b.id))); } return n; }

const COLS = ['sku', 'title', 'publisher_id', 'category_id', 'year', 'pages', 'isbn', 'lang', 'lang_hint', 'binding', 'cond', 'defects', 'descr', 'h', 'w', 't', 'volumes', 'price', 'status', 'rare', 'adult', 'color', 'source_url', 'city', 'marks', 'completeness', 'set_kind', 'volumes_total', 'vol_label', 'no_isbn', 'weight', 'ready'];
const BLANK = { defects: '', descr: '', marks: '', completeness: '', volumes: 1, rare: 0, adult: 0, no_isbn: 0, ready: 0 }; // столбцы, где пусто это не NULL
export const SET_KIND = { multi: 'многотомное издание', set: 'комплект', part: 'отдельный том' };
const HIST = { title: 'название', sku: 'номер', price: 'цена', status: 'состояние', isbn: 'ISBN', year: 'год', city: 'город', pages: 'страницы', cond: 'сохранность', defects: 'дефекты', marks: 'надписи', completeness: 'комплектность', category_id: 'раздел', publisher_id: 'издательство', lang: 'язык', binding: 'переплёт', h: 'высота', w: 'ширина', t: 'толщина', volumes: 'томов', descr: 'описание', rare: 'редкая' };
/** Создаёт или меняет книгу. Меняются только переданные поля. authors: массив имён, publisher: имя.
    stock: у новой книги число экземпляров; у существующей правка проходит только вместе с was_stock (сколько человек видел на экране). */
export function saveBook(id, d) {
  return tx(() => {
    d = { ...d }; if ('publisher' in d) d.publisher_id = ensure('publishers', d.publisher);
    if (d.isbn) { const n = isbn13(d.isbn); if (!n) throw new UserError('ISBN «' + clip(d.isbn, 30) + '» не проходит проверку контрольной цифры'); d.isbn = n; } else if ('isbn' in d) d.isbn = null;
    if ('title' in d && !clip(d.title, 500)) throw new UserError('Нужно название книги');
    if ('sku' in d) { d.sku = clip(d.sku, 40); if (!/^[\p{L}\d][\p{L}\d._-]*$/u.test(d.sku) || d.sku.endsWith('.') || /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(d.sku)) throw new UserError('Номер книги: буквы, цифры, точка, дефис. Начинается с буквы или цифры'); const o = get('SELECT id FROM books WHERE sku=?', d.sku); if (o && o.id !== id) throw new UserError(`Номер ${d.sku} уже занят другой книгой`); }
    const t = now(), keys = COLS.filter(k => k in d), old = id && get('SELECT * FROM books WHERE id=?', id);
    if (id && !old) throw new UserError('Книга не найдена', 404); for (const k of keys) if (d[k] == null && k in BLANK) d[k] = BLANK[k]; if (d.isbn) { d.no_isbn = 0; if (!keys.includes('no_isbn')) keys.push('no_isbn'); }
    if (!id) {
      if (!d.sku || !d.title) throw new UserError('Нужны номер и название книги');
      const slug = (slugify(d.title) + '-' + slugify(d.sku)).slice(0, 110);
      id = Number(run(`INSERT INTO books(${[...keys, 'slug', 'stock', 'created_at', 'updated_at', 'published_at']}) VALUES(${keys.map(() => '?')},?,0,?,?,?)`, ...keys.map(k => d[k] ?? null), slug, t, t, d.status === 'published' ? t : null).lastInsertRowid);
      addCopies(id, Math.max(0, Math.min(9999, d.stock ?? 1))); if (/^https:\/\/oldbook\.kz\//.test(d.source_url || '')) run("INSERT OR IGNORE INTO listings(channel,book_id,url) SELECT 'oldbook',?,? WHERE EXISTS(SELECT 1 FROM channels WHERE code='oldbook')", id, d.source_url);
    } else {
      const diff = keys.filter(k => HIST[k] && (d[k] ?? null) !== (old[k] ?? null)); if (diff.length) run('INSERT INTO book_history(book_id,at,who,changes) VALUES(?,?,?,?)', id, t, who(), JSON.stringify(Object.fromEntries(diff.map(k => [HIST[k], [short(old[k]), short(d[k])]]))));
      if ('stock' in d) setCount(id, d.stock, d.was_stock);
      const set = keys.map(k => k + '=?'); if (set.length) run(`UPDATE books SET ${set}, updated_at=? WHERE id=?`, ...keys.map(k => d[k] ?? null), t, id);
      if (d.status === 'published' && !old.published_at) run('UPDATE books SET published_at=? WHERE id=?', t, id);
      // Адрес страницы меняем только у ещё не опубликованной книги: у опубликованной ссылки должны жить.
      if ((d.title || d.sku) && !old.published_at) { const n = get('SELECT sku,title FROM books WHERE id=?', id); run('UPDATE books SET slug=? WHERE id=?', (slugify(n.title) + '-' + slugify(n.sku)).slice(0, 110), id); }
    }
    if (d.authors) {
      run('DELETE FROM book_authors WHERE book_id=?', id); const names = [...new Set(d.authors.map(a => clip(a, 200)).filter(Boolean))];
      names.forEach((a, i) => run('INSERT OR IGNORE INTO book_authors VALUES(?,?,?)', id, ensure('authors', a), i));
      run('UPDATE books SET author_text=? WHERE id=?', names.join(', '), id);
    }
    if (!old || ['title', 'authors', 'publisher', 'publisher_id', 'sku', 'isbn', 'descr'].some(k => k in d)) reindex(id);
    dropFacets(); return id;
  });
}

const short = v => v == null ? null : typeof v === 'string' && v.length > 160 ? v.slice(0, 160) + '…' : v;

// ---------- поиск и отбор ----------
export const SORTS = { new: 'b.published_at DESC, b.id DESC', cheap: 'b.price, b.id', dear: 'b.price DESC, b.id DESC', title: 'b.title, b.id', old: 'b.year, b.id', young: 'b.year DESC, b.id DESC' };
export function ftsQuery(q) {
  const w = (/^[a-z\d\s,.;'\[\]`]+$/i.test(q) && /[,.;'\[\]`]\w|\w[;'\[\]`]/.test(q) ? norm(q).match(/[a-z\d,.;'\[\]`]+/g) : norm(q).match(/[\p{L}\p{N}]+/gu)); if (!w) return null;
  // Каждое слово ищется как есть, латиницей и в другой раскладке: «abay», «абай» и «f,fq» находят одно и то же.
  return w.slice(0, 8).map(x => `("${x}"*${altQuery(x).map(a => ` OR alt:"${a}"*`).join('')})`).join(' AND ');
}
function where(f, skip, sort) {
  const w = ["b.status='published'"], p = [];
  if (!f.sold) w.push('b.stock>0');
  if (sort === 'cheap') w.push('b.price IS NOT NULL'); if (sort === 'old') w.push('b.year IS NOT NULL');
  if (f.q) {
    const i = isbn13(f.q);
    if (i) { w.push('b.isbn=?'); p.push(i); }
    else { const m = ftsQuery(f.q); if (m) { w.push('b.id IN (SELECT rowid FROM books_fts WHERE books_fts MATCH ?)'); p.push(m); } else w.push('0'); }
  }
  if (f.cat && skip !== 'cat') { w.push('b.category_id IN (SELECT id FROM categories WHERE id=? OR parent_id=?)'); p.push(f.cat, f.cat); }
  if (f.author) { w.push('b.id IN (SELECT book_id FROM book_authors WHERE author_id=?)'); p.push(f.author); }
  if (f.pub && skip !== 'pub') { w.push('b.publisher_id=?'); p.push(f.pub); }
  if (f.lang && skip !== 'lang') { w.push('b.lang=?'); p.push(f.lang); }
  if (f.cond && skip !== 'cond') { w.push('b.cond=?'); p.push(f.cond); }
  if (f.binding && skip !== 'binding') { w.push('b.binding=?'); p.push(f.binding); }
  if (f.pmin != null) { w.push('b.price>=?'); p.push(f.pmin); } if (f.pmax != null) { w.push('b.price<=?'); p.push(f.pmax); }
  if (f.ymin != null) { w.push('b.year>=?'); p.push(f.ymin); } if (f.ymax != null) { w.push('b.year<=?'); p.push(f.ymax); }
  if (f.rare) w.push('b.rare=1');
  if (f.ids) { w.push(`b.id IN (${f.ids.map(Number).join(',') || 0})`); }
  return [w.join(' AND '), p];
}
export const CARD = 'b.id,b.sku,b.slug,b.title,b.author_text author,b.price,b.stock,b.year,b.cond,b.cover,b.color,b.h,b.w,b.t,b.volumes,b.adult,b.binding';
export function find(f, { sort = 'new', limit = 48, offset = 0 } = {}) {
  const [w, p] = where(f, null, sort), o = SORTS[sort] || SORTS.new; // сначала только номера по индексу, потом сами книги
  return all(`SELECT ${CARD} FROM (SELECT b.id i FROM books b WHERE ${w} ORDER BY ${o} LIMIT ? OFFSET ?) x JOIN books b ON b.id=x.i ORDER BY ${o}`, ...p, limit, offset);
}
export function count(f, sort) { return memo('n' + sort + JSON.stringify(f), () => { const [w, p] = where(f, null, sort); return get(`SELECT count(*) n FROM books b WHERE ${w}`, ...p).n; }); }

const cache = new Map();
/** Общая память витрины. Сбрасывается при каждом изменении книг и остатков, живёт не дольше минуты. */
export function memo(key, fn) { const h = cache.get(key); if (h && h.at > now() - 60e3) return h.v; const v = fn(); if (cache.size > 500) cache.clear(); cache.set(key, { at: now(), v }); return v; }
export const dropFacets = () => cache.clear();
/** Сколько книг даст каждый вариант фильтра при остальных выбранных. */
export const facets = f => memo('f' + JSON.stringify(f), () => {
  const grp = (skip, sel, join = '', order = 'n DESC') => { const [w, p] = where(f, skip); return all(`SELECT ${sel}, count(*) n FROM books b ${join} WHERE ${w} GROUP BY 1 ORDER BY ${order} LIMIT 60`, ...p); };
  const [w, p] = where({ ...f, pmin: null, pmax: null, ymin: null, ymax: null });
  return {
    cat: grp('cat', 'coalesce(c.parent_id,c.id) id', 'JOIN categories c ON c.id=b.category_id'),
    pub: grp('pub', 'b.publisher_id id, pb.name name', 'JOIN publishers pb ON pb.id=b.publisher_id'),
    lang: grp('lang', 'b.lang id').filter(r => r.id), cond: grp('cond', 'b.cond id').filter(r => r.id), binding: grp('binding', 'b.binding id').filter(r => r.id),
    range: get(`SELECT min(price) p0,max(price) p1,min(year) y0,max(year) y1 FROM books b WHERE ${w}`, ...p)
  };
});

export const categories = () => all('SELECT * FROM categories ORDER BY pos, name');
export function bookBySlug(slug) { return get(`SELECT b.*, p.name publisher, p.slug publisher_slug, c.name cat, c.name_kk cat_kk, c.name_en cat_en, c.slug cat_slug, c.parent_id cat_parent FROM books b LEFT JOIN publishers p ON p.id=b.publisher_id LEFT JOIN categories c ON c.id=b.category_id WHERE b.slug=?`, slug); }
export const authorsOf = id => all('SELECT a.* FROM authors a JOIN book_authors ba ON ba.author_id=a.id WHERE ba.book_id=? ORDER BY ba.pos', id);
export const photosOf = id => all("SELECT * FROM photos WHERE book_id=? ORDER BY CASE kind WHEN 'front' THEN 0 WHEN 'spine' THEN 1 WHEN 'back' THEN 2 WHEN 'title' THEN 3 ELSE 4 END, vol, pos, id", id);
/** Название без «в 2 томах», «том 3» и знаков: по нему узнаются разные издания одного произведения. */
const workKey = t => { const s = norm(t); return s.replace(/(?<!\p{L})(?:(?:в|екі|үш|төрт|бес)\s+)?(?:\d+[-\s]*)?(?:том(?:а|ах|ов|дық)?|тт?)(?!\p{L})\.?\s*\d*/gu, ' ').replace(/(?<!\p{L})(?:книга|кн|часть|ч)\.?\s*\d+/gu, ' ').replace(/[^\p{L}\p{N}]+/gu, ' ').trim() || s; };
/** Книги того же автора: другие издания этой же книги отдельно от остальных. Проданные издания не показываются. */
export function editions(b, n = 6) {
  const l = all(`SELECT ${CARD} FROM books b WHERE b.status='published' AND b.stock>0 AND b.id<>? AND b.id IN (SELECT book_id FROM book_authors WHERE author_id IN (SELECT author_id FROM book_authors WHERE book_id=?)) ORDER BY b.year, b.id LIMIT 200`, b.id, b.id), k = workKey(b.title);
  return { same: l.filter(x => workKey(x.title) === k).slice(0, n), other: l.filter(x => workKey(x.title) !== k).slice(0, n) };
}
/** Похожие: тот же раздел с близкой ценой. Только то, что есть в наличии. */
export function related(b, n = 6, seen = new Set()) {
  const W = "b.status='published' AND b.stock>0 AND b.id<>?", p = b.price ?? 0, a = [];
  if (b.category_id) { a.push(...[...all(`SELECT ${CARD} FROM books b WHERE ${W} AND b.category_id=? AND b.price>=? ORDER BY b.price LIMIT ?`, b.id, b.category_id, p, n * 2), ...all(`SELECT ${CARD} FROM books b WHERE ${W} AND b.category_id=? AND b.price<? ORDER BY b.price DESC LIMIT ?`, b.id, b.category_id, p, n * 2)].filter(x => !seen.has(x.id)).sort((x, y) => Math.abs(x.price - p) - Math.abs(y.price - p)).slice(0, n - a.length)); }
  return a;
}
export function collectionBooks(c, limit = 200) {
  const manual = all(`SELECT ${CARD} FROM collection_books cb JOIN books b ON b.id=cb.book_id WHERE cb.collection_id=? AND b.status='published' AND b.stock>0 ORDER BY cb.pos, b.id LIMIT ?`, c.id, limit);
  if (c.year_max == null && c.year_min == null && c.category_id == null && c.price_max == null) return manual;
  const f = { ymax: c.year_max, ymin: c.year_min, cat: c.category_id, pmax: c.price_max }, seen = new Set(manual.map(b => b.id));
  return [...manual, ...find(f, { sort: c.year_max != null ? 'old' : 'new', limit }).filter(b => !seen.has(b.id))].slice(0, limit);
}
