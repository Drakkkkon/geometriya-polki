/* Живая сверка с oldbook.kz по открытой странице товара. Выключена, пока владелец не включит её в админке («Остатки»).
   Служебный /shop/api/ сайта закрыт для программ его же robots.txt, поэтому сюда не обращаемся. Страница читается так же, как её видит покупатель:
   «SKU: 16920», «В наличии: 1 шт.» или «Нет в наличии». Любое сомнение (не тот номер, оба ответа сразу, вид страницы изменился) значит «неизвестно»:
   покупка тогда не подтверждается сама. На oldbook.kz ничего не записывается. */
import { all, get, now } from './db.js';
import { sync } from './stock.js';

const PAGE = /^https:\/\/oldbook\.kz\/shop\/products\/[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const text = h => h.replace(/<(script|style|template|noscript)\b[\s\S]*?<\/\1>/gi, ' ').replace(/<!--[\s\S]*?-->/g, '').replace(/<[^>]+>/g, ' ').replace(/&nbsp;|\u00a0/g, ' ').replace(/\s+/g, ' ');
/** Возвращает число экземпляров или null, если понять нельзя. */
export function readPage(html, sku) {
  const t = text(html), s = [...t.matchAll(/SKU:?\s*([\p{L}\d._-]+)/gu)].map(m => m[1]); if (!s.length || s.some(x => x !== String(sku))) return null;
  const head = t.slice(t.search(/SKU:?\s*/), t.search(/(С этим товаром покупают|Похожие товары)/) > 0 ? t.search(/(С этим товаром покупают|Похожие товары)/) : undefined);
  const yes = /В наличии:?\s*(\d{1,4})\s*шт/i.exec(head), no = /Нет в наличии/i.test(head); return yes && no ? null : yes ? +yes[1] : no ? 0 : null;
}
export async function fetchStock(url, sku, ms = 4000, f = fetch) {
  if (!PAGE.test(url || '')) return null;
  try { const r = await f(url, { redirect: 'error', signal: AbortSignal.timeout(ms), headers: { 'user-agent': 'GeometriyaPolki/2.1 (sverka ostatkov; vladelets oldbook.kz)' } }); if (r.status !== 200 || +r.headers.get('content-length') > 3e6) return null; const b = await r.text(); return b.length > 3e6 ? null : readPage(b, sku); } catch { return null; }
}
const FRESH = 90e3; // за последние полторы минуты уже смотрели: второй раз сайт не беспокоим
/** Сверяет книги перед оформлением и перед списанием денег. Ничего не бросает: нет ответа, значит остаток просто останется несвежим. */
export async function recheck(bookIds, ms = 4000) {
  const l = bookIds.flatMap(id => id ? all("SELECT l.*, b.sku FROM listings l JOIN channels k ON k.code=l.channel JOIN books b ON b.id=l.book_id WHERE k.enabled=1 AND k.mode='page' AND k.code='oldbook' AND l.book_id=? AND l.seen_at<?", id, now() - FRESH) : []).slice(0, 12);
  await Promise.all(l.map(async x => { const at = now(), n = await fetchStock(x.url, x.sku, ms); if (n != null) sync('oldbook', [{ sku: x.sku, stock: n }], { at }); })); return l.length;
}
/** Фоновый обход: по одной странице, начиная с тех, что смотрели давно. 5000 книг при странице в 5 секунд занимают около 7 часов. */
let busy = false;
export async function patrol(n = 10) {
  if (busy || !get("SELECT 1 FROM channels WHERE code='oldbook' AND enabled=1 AND mode='page'")) return 0; busy = true; let k = 0;
  try { for (const x of all("SELECT l.*, b.sku FROM listings l JOIN books b ON b.id=l.book_id WHERE l.channel='oldbook' AND b.status='published' AND b.stock>0 AND l.url IS NOT NULL ORDER BY l.seen_at LIMIT ?", n)) { const at = now(), s = await fetchStock(x.url, x.sku, 8000); if (s == null) { if (++k > 2) break; } else sync('oldbook', [{ sku: x.sku, stock: s }], { at }); await new Promise(r => setTimeout(r, 5000)); } } finally { busy = false; } return k;
}
