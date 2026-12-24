import { all, get, run, tx, now } from './db.js';
import { slugify, norm, isbn13, clip, UserError } from './util.js';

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
  run('INSERT INTO books_fts(rowid,title,author,publisher,codes,descr) VALUES(?,?,?,?,?,?)', id, norm(b.title), norm(b.author_text), norm(b.pub), [b.sku, b.isbn].filter(Boolean).join(' '), norm(b.descr));
}

const COLS = ['sku', 'title', 'publisher_id', 'category_id', 'year', 'pages', 'isbn', 'lang', 'lang_hint', 'binding', 'cond', 'defects', 'descr', 'h', 'w', 't', 'volumes', 'price', 'stock', 'status', 'rare', 'adult', 'color', 'source_url'];
/** Создаёт или меняет книгу. Меняются только переданные поля. authors: массив имён, publisher: имя. */
export function saveBook(id, d) {
  return tx(() => {
    d = { ...d }; if ('publisher' in d) d.publisher_id = ensure('publishers', d.publisher);
    if (d.isbn) { const n = isbn13(d.isbn); if (!n) throw new UserError('ISBN «' + clip(d.isbn, 30) + '» не проходит проверку контрольной цифры'); d.isbn = n; } else if ('isbn' in d) d.isbn = null;
    if ('title' in d && !clip(d.title, 500)) throw new UserError('Нужно название книги');
    if ('sku' in d) { d.sku = clip(d.sku, 40); if (!/^[\p{L}\d._-]+$/u.test(d.sku)) throw new UserError('Номер книги: буквы, цифры, точка, дефис'); const o = get('SELECT id FROM books WHERE sku=?', d.sku); if (o && o.id !== id) throw new UserError(`Номер ${d.sku} уже занят другой книгой`); }
    const t = now(), keys = COLS.filter(k => k in d), old = id && get('SELECT * FROM books WHERE id=?', id);
    if (id && !old) throw new UserError('Книга не найдена', 404);
    if (!id) {
      if (!d.sku || !d.title) throw new UserError('Нужны номер и название книги');
      const slug = (slugify(d.title) + '-' + slugify(d.sku)).slice(0, 110);
      id = Number(run(`INSERT INTO books(${[...keys, 'slug', 'created_at', 'updated_at', 'published_at']}) VALUES(${keys.map(() => '?')},?,?,?,?)`, ...keys.map(k => d[k] ?? null), slug, t, t, d.status === 'published' ? t : null).lastInsertRowid);
    } else {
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

// ---------- поиск и отбор ----------
export const SORTS = { new: 'b.published_at DESC, b.id DESC', cheap: 'b.price, b.id', dear: 'b.price DESC, b.id DESC', title: 'b.title, b.id', old: 'b.year, b.id', young: 'b.year DESC, b.id DESC' };
export function ftsQuery(q) {
  const w = norm(q).match(/[\p{L}\p{N}]+/gu); if (!w) return null;
  return w.slice(0, 8).map(x => `"${x}"*`).join(' ');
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
export function bookBySlug(slug) { return get(`SELECT b.*, p.name publisher, p.slug publisher_slug, c.name cat, c.slug cat_slug, c.parent_id cat_parent FROM books b LEFT JOIN publishers p ON p.id=b.publisher_id LEFT JOIN categories c ON c.id=b.category_id WHERE b.slug=?`, slug); }
export const authorsOf = id => all('SELECT a.* FROM authors a JOIN book_authors ba ON ba.author_id=a.id WHERE ba.book_id=? ORDER BY ba.pos', id);
export const photosOf = id => all("SELECT * FROM photos WHERE book_id=? ORDER BY CASE kind WHEN 'front' THEN 0 WHEN 'spine' THEN 1 WHEN 'back' THEN 2 WHEN 'title' THEN 3 ELSE 4 END, vol, pos, id", id);
/** Похожие: сначала тот же автор, потом тот же раздел с близкой ценой. Только то, что есть в наличии. */
export function related(b, n = 6) {
  const W = "b.status='published' AND b.stock>0 AND b.id<>?", p = b.price ?? 0, a = all(`SELECT ${CARD} FROM books b WHERE ${W} AND b.id IN (SELECT book_id FROM book_authors WHERE author_id IN (SELECT author_id FROM book_authors WHERE book_id=?)) LIMIT ?`, b.id, b.id, n);
  if (a.length < n && b.category_id) { const seen = new Set(a.map(x => x.id)); a.push(...[...all(`SELECT ${CARD} FROM books b WHERE ${W} AND b.category_id=? AND b.price>=? ORDER BY b.price LIMIT ?`, b.id, b.category_id, p, n * 2), ...all(`SELECT ${CARD} FROM books b WHERE ${W} AND b.category_id=? AND b.price<? ORDER BY b.price DESC LIMIT ?`, b.id, b.category_id, p, n * 2)].filter(x => !seen.has(x.id)).sort((x, y) => Math.abs(x.price - p) - Math.abs(y.price - p)).slice(0, n - a.length)); }
  return a;
}
export function collectionBooks(c, limit = 200) {
  const manual = all(`SELECT ${CARD} FROM collection_books cb JOIN books b ON b.id=cb.book_id WHERE cb.collection_id=? AND b.status='published' AND b.stock>0 ORDER BY cb.pos, b.id LIMIT ?`, c.id, limit);
  if (c.year_max == null && c.year_min == null && c.category_id == null && c.price_max == null) return manual;
  const f = { ymax: c.year_max, ymin: c.year_min, cat: c.category_id, pmax: c.price_max }, seen = new Set(manual.map(b => b.id));
  return [...manual, ...find(f, { sort: c.year_max != null ? 'old' : 'new', limit }).filter(b => !seen.has(b.id))].slice(0, limit);
}
