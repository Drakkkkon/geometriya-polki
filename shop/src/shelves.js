import { all, get, run, tx } from './db.js';
import { url } from './photos.js';

// Стандартная полка проекта: 1000 × 260 × 240 мм.
export const SHELF = { W: 1000, H: 260, D: 240 };
const GAP = 1.5, FACE_GAP = 16, STACK_MAX = 150;
const size = b => ({ h: b.h || 210, w: b.w || 140, t: Math.max(4, b.t || 35) });

/** Раскладывает книги ряда по миллиметрам. Последняя группа (обложки или стопка) уходит к правому краю. */
function layRow(books) {
  const out = []; let x = 6, stack = null, hi = 0;
  for (const b of books) {
    const s = size(b);
    if (b.mode === 'lie') {
      const th = s.t * b.volumes; if (!stack || stack.y + th > STACK_MAX) { if (stack) x = stack.x + stack.w + FACE_GAP; stack = { x: x + 6, y: 0, w: 0 }; }
      for (let v = 1; v <= b.volumes; v++) { out.push({ b, v, kind: 'lie', x: stack.x, y: stack.y, w: s.h, h: s.t, g: out.length }); stack.y += s.t; }
      stack.w = Math.max(stack.w, s.h); hi = Math.max(hi, stack.x + stack.w); continue;
    }
    if (stack) { x = stack.x + stack.w + FACE_GAP; stack = null; }
    if (b.mode === 'face') { out.push({ b, v: 1, kind: 'face', x: x + FACE_GAP / 2, y: 0, w: s.w, h: s.h }); x += s.w + FACE_GAP; }
    else for (let v = 1; v <= b.volumes; v++) { out.push({ b, v, kind: 'spine', x, y: 0, w: s.t, h: s.h }); x += s.t + GAP; }
    hi = Math.max(hi, x);
  }
  let i = out.length; while (i > 0 && out[i - 1].kind !== 'spine') i--;
  const free = SHELF.W - 8 - hi; if (i > 0 && i < out.length && free > 0) for (let j = i; j < out.length; j++) out[j].x += free;
  return { items: out, used: hi };
}

export function cabinets(onlyVisible = true) { return all(`SELECT * FROM cabinets ${onlyVisible ? 'WHERE visible=1' : ''} ORDER BY pos, id`); }

/** Шкафы с книгами, которые сейчас можно купить. Проданная книга исчезает с полки сама, вернувшаяся встаёт на своё место. */
export function room({ admin = false } = {}) {
  const spines = new Map(); for (const p of all("SELECT book_id,vol,key FROM photos WHERE kind='spine' ORDER BY pos DESC,id DESC")) spines.set(p.book_id + ':' + p.vol, p.key);
  const rows = all(`SELECT p.cabinet_id,p.row,p.pos,p.mode,b.id,b.sku,b.slug,b.title,b.author_text author,b.price,b.h,b.w,b.t,b.volumes,b.color,b.cover,b.year,b.cond,b.adult,b.binding
    FROM placements p JOIN books b ON b.id=p.book_id WHERE b.status='published' AND b.stock>0 ORDER BY p.cabinet_id,p.row,p.pos`);
  const backs = new Map(all("SELECT book_id,min(key) key FROM photos WHERE kind='back' GROUP BY 1").map(r => [r.book_id, r.key]));
  return cabinets(!admin).map(c => ({
    id: c.id, slug: c.slug, title: c.title, title_kk: c.title_kk, title_en: c.title_en, hall: c.hall, note: c.note, rows: Array.from({ length: c.rows }, (_, i) => {
      const r = layRow(rows.filter(b => b.cabinet_id === c.id && b.row === i));
      return { used: Math.round(r.used), items: r.items.map(it => ({ id: it.b.id, v: it.v, kind: it.kind, x: +it.x.toFixed(1), y: +it.y.toFixed(1), w: +it.w.toFixed(1), h: +it.h.toFixed(1), spine: spines.get(it.b.id + ':' + it.v) || null, book: it.b, back: backs.get(it.b.id) || null })) };
    })
  }));
}
/** Данные для сцены в браузере. */
export function roomData({ hall, name = k => k.title, cond = x => x, base = '' } = {}) {
  const books = {};
  const cabs = room().filter((c, i) => !hall || (hall === '*8' ? i < 8 : c.hall === hall)).map(c => ({ t: name(c), s: c.slug, r: c.rows.map(r => r.items.map(i => {
    const b = i.book; books[b.id] ||= { u: base + '/book/' + b.slug, t: b.title, a: b.author, p: b.price, d: [b.h || 210, b.w || 140, b.t || 35], c: b.color || '#6b5a48', f: b.cover, k: i.back, y: b.year, q: b.cond && cond(b.cond), n: b.volumes, sku: b.sku, x: b.adult, bd: b.binding, sp: i.spine };
    return [b.id, i.v, i.kind[0], i.x, i.y, i.w, i.h, i.spine];
  })) }));
  return { W: SHELF.W, H: SHELF.H, D: SHELF.D, cabs, books };
}
export const spineUrl = (k, s = 360) => url(k, s);

/** Расставляет книги шкафа сама: мягкие между твёрдыми (им нужна опора), высокие лежат, часть стоит обложкой вперёд. */
export function arrange(cabId, ids) {
  const cab = get('SELECT * FROM cabinets WHERE id=?', cabId), rows = cab.rows;
  let books = ids.map(id => get('SELECT id,title,author_text,h,w,t,volumes,binding,cover,spine FROM books WHERE id=?', id)).filter(Boolean);
  books.sort((a, b) => a.author_text.localeCompare(b.author_text, 'ru') || a.title.localeCompare(b.title, 'ru'));
  for (const b of books) { const s = size(b); b.mode = s.h > SHELF.H - 8 || !b.spine ? (s.h <= SHELF.H - 8 && b.cover ? 'face' : 'lie') : 'spine'; }
  // Обложкой вперёд: столько, чтобы полки выглядели заполненными.
  const width = b => { const s = size(b); return b.mode === 'spine' ? (s.t + GAP) * b.volumes : b.mode === 'face' ? s.w + FACE_GAP : 0; };
  const budget = rows * (SHELF.W - 60); let used = books.reduce((n, b) => n + width(b), 0);
  const pool = books.filter(b => b.mode === 'spine' && b.cover && b.volumes === 1), max = Math.ceil(books.length * (books.length < 14 ? .6 : .48)), step = 0.618034; let faces = books.filter(b => b.mode === 'face').length;
  for (let i = 0; i < pool.length * 3 && faces < max; i++) { const b = pool[Math.floor(((i + 1) * step % 1) * pool.length)]; if (!b || b.mode !== 'spine') continue; const s = size(b), add = s.w + FACE_GAP - s.t; if (used + add > budget - 90 * rows) continue; b.mode = 'face'; used += add; faces++; }
  // Небольшая стопка лежащих книг в одном из рядов
  const lie = books.filter(b => b.mode === 'spine' && b.volumes === 1 && b.binding === 'hard'); if (!books.some(b => b.mode === 'lie') && lie.length > 14) for (const b of lie.slice(-4)) b.mode = 'lie';
  const sp = books.filter(b => b.mode === 'spine'), fc = books.filter(b => b.mode === 'face'), ly = books.filter(b => b.mode === 'lie');
  // Корешки делим по ширине поровну, обложки добавляем туда, где свободнее
  const R = Array.from({ length: rows }, () => ({ s: [], f: [], l: [], w: 0 })); const spW = sp.reduce((n, b) => n + width(b), 0); let acc = 0;
  for (const b of sp) { const i = Math.min(rows - 1, Math.floor((acc + width(b) / 2) / (spW || 1) * rows)); acc += width(b); R[i].s.push(b); R[i].w += width(b); }
  if (ly.length) { const r = R[rows - 1]; let h = 0, w = 0; for (const b of ly) { const t = size(b).t * b.volumes; if (h + t > STACK_MAX) { r.w += w + FACE_GAP; h = 0; w = 0; } h += t; w = Math.max(w, size(b).h); r.l.push(b); } r.w += w + FACE_GAP; }
  for (const b of fc) { const r = R.reduce((a, x) => x.w < a.w ? x : a); r.f.push(b); r.w += width(b); }
  tx(() => {
    run('DELETE FROM placements WHERE cabinet_id=?', cabId);
    R.forEach((r, ri) => {
      const soft = r.s.filter(b => b.binding === 'soft'), hard = r.s.filter(b => b.binding !== 'soft'); let run1 = hard;
      if (soft.length && hard.length > 1) { const m = Math.ceil(hard.length / 2); run1 = [...hard.slice(0, m), ...soft, ...hard.slice(m)]; } else run1 = [...hard, ...soft];
      const mid = Math.ceil(run1.length * .55), fm = Math.floor(r.f.length / 2);
      const order = ri % 2 ? [...r.f.slice(0, fm), ...run1, ...r.f.slice(fm), ...r.l] : [...run1.slice(0, mid), ...r.f.slice(0, fm), ...run1.slice(mid), ...r.f.slice(fm), ...r.l];
      order.forEach((b, i) => run('INSERT OR REPLACE INTO placements(book_id,cabinet_id,row,pos,mode) VALUES(?,?,?,?,?)', b.id, cabId, ri, i, b.mode));
    });
  });
}
export const rowUse = (cabId, row) => layRow(all('SELECT b.*, p.mode FROM placements p JOIN books b ON b.id=p.book_id WHERE p.cabinet_id=? AND p.row=? ORDER BY p.pos', cabId, row)).used;
