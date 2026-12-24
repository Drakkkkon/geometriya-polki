/* Остатки. Единица учёта: физический экземпляр (таблица copies) с неизменным номером uid.
   books.stock считает сама база по экземплярам «в наличии», поэтому второй независимой цифры остатка нет.
   Другие площадки (oldbook.kz) сообщают, что видят они. Их сведения могут только убрать книгу из продажи у нас, но не вернуть её:
   вернуть экземпляр в продажу может лишь отмена нашего заказа или человек. */
import { all, get, run, tx, now, who, setting } from './db.js';
import { UserError } from './util.js';
import { notifyOwner } from './notify.js';

export const STATES = { available: 'В наличии', reserved: 'Зарезервирована', awaiting_payment: 'Ожидает оплаты', paid: 'Оплачена', sold: 'Продана', returned: 'Возвращена', withdrawn: 'Снята с продажи' };
const FLOW = {
  available: ['reserved', 'awaiting_payment', 'paid', 'sold', 'withdrawn'], reserved: ['available', 'awaiting_payment', 'paid', 'returned', 'withdrawn', 'sold'], awaiting_payment: ['available', 'reserved', 'paid', 'withdrawn', 'sold'],
  paid: ['sold', 'available', 'returned', 'withdrawn'], sold: ['returned'], returned: ['available', 'withdrawn'], withdrawn: ['available', 'sold', 'reserved', 'awaiting_payment', 'paid']
};
export const canMove = (a, b) => FLOW[a]?.includes(b);

/** Единственное место, где меняется состояние экземпляра. Условие state=? не даёт двум действиям одновременно забрать одну книгу. */
export function move(copy, to, why = '', { order = copy.order_id, channel, price } = {}) {
  if (copy.state === to) return true; if (!canMove(copy.state, to)) throw new UserError(`Экземпляр ${copy.uid}: из состояния «${STATES[copy.state]}» нельзя перейти в «${STATES[to]}»`, 409);
  const r = run('UPDATE copies SET state=?, order_id=?, channel=?, price=coalesce(?,price), updated_at=? WHERE id=? AND state=?', to, order ?? null, channel ?? (to === 'available' ? '' : copy.channel), price ?? null, now(), copy.id, copy.state);
  if (r.changes !== 1) return false;
  run('INSERT INTO copy_events(copy_id,at,was,state,who,why,order_id) VALUES(?,?,?,?,?,?,?)', copy.id, now(), copy.state, to, who(), why, order ?? null); copy.state = to; return true;
}
export function addCopies(bookId, n, why = 'поступила') {
  for (let i = 0; i < n; i++) {
    let k = get('SELECT count(*) n FROM copies WHERE book_id=?', bookId).n + 1; while (get('SELECT 1 FROM copies WHERE uid=?', `GP${bookId}-${k}`)) k++;
    const id = run('INSERT INTO copies(uid,book_id,created_at,updated_at) VALUES(?,?,?,?)', `GP${bookId}-${k}`, bookId, now(), now()).lastInsertRowid;
    run("INSERT INTO copy_events(copy_id,at,was,state,who,why) VALUES(?,?,NULL,'available',?,?)", id, now(), who(), why);
  }
}
export const copiesOf = id => all('SELECT c.*, o.number FROM copies c LEFT JOIN orders o ON o.id=c.order_id WHERE c.book_id=? ORDER BY c.id', id);
export const orderCopies = id => all('SELECT c.*, b.title, b.sku FROM order_copies oc JOIN copies c ON c.id=oc.copy_id JOIN books b ON b.id=c.book_id WHERE oc.order_id=? ORDER BY c.id', id);
const free = (bookId, n) => all("SELECT * FROM copies WHERE book_id=? AND state='available' ORDER BY id LIMIT ?", bookId, n);

/** Правка остатка человеком. was: сколько было на экране, когда он открыл страницу. Если с тех пор книгу купили, правка не проходит. */
export function setCount(bookId, n, was) {
  return tx(() => {
    const cur = get("SELECT count(*) n FROM copies WHERE book_id=? AND state='available'", bookId).n; if (was == null || n === was) return false;
    if (cur !== was) throw new UserError(`Остаток изменился, пока страница была открыта: было ${was}, сейчас ${cur}. Обновите страницу.`, 409);
    if (n > cur) addCopies(bookId, n - cur, 'добавлена вручную'); else for (const c of free(bookId, cur - n)) move(c, 'withdrawn', 'остаток уменьшен вручную'); return true;
  });
}

// ---------- занять и отпустить под заказ ----------
export function hold(orderId, bookId, qty, state, price) {
  const l = free(bookId, qty); if (l.length < qty) return false;
  for (const c of l) { if (!move(c, state, 'заказ оформлен', { order: orderId, channel: 'shop', price })) return false; run('INSERT OR IGNORE INTO order_copies VALUES(?,?)', orderId, c.id); askRemove(c, orderId); } return true;
}
/** Меняет состояние всех экземпляров заказа, которые ещё за ним числятся. */
export function moveOrder(orderId, to, why) { for (const c of all("SELECT * FROM copies WHERE order_id=? AND state NOT IN ('available','returned','withdrawn')", orderId)) if (canMove(c.state, to)) move(c, to, why); }
/** Отмена заказа. shipped: книга ещё в дороге и вернётся на проверку, а не сразу в продажу. */
export function release(orderId, { shipped = false, why = 'заказ отменён' } = {}) {
  const back = [];
  for (const c of all("SELECT * FROM copies WHERE order_id=? AND state IN ('reserved','awaiting_payment','paid')", orderId)) {
    const t = all('SELECT * FROM stock_tasks WHERE copy_id=? AND order_id=? ORDER BY id', c.id, orderId), ask = t.find(x => x.kind === 'ask' && !x.done_at);
    for (const x of t) if (x.kind === 'remove' && !x.done_at) close(x, 'заказ отменён, снимать не нужно');
    if (shipped) { move(c, 'returned', why + ', книга возвращается', { order: orderId }); continue; }
    if (ask) { move(c, 'withdrawn', why + '; неизвестно, не продана ли книга на другой площадке', { order: null }); continue; }
    move(c, 'available', why, { order: null }); back.push(c.id); const rm = t.find(x => x.kind === 'remove' && x.result === 'снята'); if (rm) task(rm.channel, c, null, 'put_back');
  }
  return back;
}
/** Пробует снова занять те же книги, когда оплата пришла после отмены. */
export function retake(orderId, state) {
  const l = orderCopies(orderId); if (!l.length) return false; const plan = [];
  for (const c of l) { const own = c.state === 'available' && !plan.some(p => p.id === c.id) ? c : free(c.book_id, 60).find(x => !plan.some(p => p.id === x.id)); if (!own) return false; plan.push(own); }
  l.forEach((c, i) => { const n = plan[i]; if (n.id !== c.id) { run('DELETE FROM order_copies WHERE order_id=? AND copy_id=?', orderId, c.id); run('INSERT OR IGNORE INTO order_copies VALUES(?,?)', orderId, n.id); } move(n, state, 'оплата пришла после отмены', { order: orderId, channel: 'shop', price: c.price }); askRemove(n, orderId); }); return true;
}

// ---------- другие площадки ----------
export const channels = (on = true) => all(`SELECT * FROM channels ${on ? 'WHERE enabled=1' : ''} ORDER BY code`);
export const channelTitle = code => ({ shop: 'этот магазин', other: 'другое место' })[code] || get('SELECT title FROM channels WHERE code=?', code)?.title || code;
const task = (channel, c, orderId, kind) => { if (get('SELECT 1 FROM stock_tasks WHERE channel=? AND copy_id=? AND kind=? AND done_at IS NULL', channel, c.id, kind)) return; run('INSERT INTO stock_tasks(at,channel,book_id,copy_id,order_id,kind) VALUES(?,?,?,?,?,?)', now(), channel, c.book_id, c.id, orderId, kind); };
const close = (t, result) => run('UPDATE stock_tasks SET done_at=?, done_by=?, result=? WHERE id=? AND done_at IS NULL', now(), who(), result, t.id);
/** Наш заказ занял экземпляр, который выставлен и на другой площадке: его надо снять там. */
function askRemove(c, orderId) {
  for (const l of all('SELECT l.*, k.title kt FROM listings l JOIN channels k ON k.code=l.channel WHERE k.enabled=1 AND l.book_id=?', c.book_id)) {
    if (l.stock === 0) continue; task(l.channel, c, orderId, 'remove'); const b = get('SELECT sku,title FROM books WHERE id=?', c.book_id); notifyOwner(`Снимите № ${b.sku} на ${l.kt}`, `«${b.title}» заказали в нашем магазине.`);
  }
}
export const openTasks = () => all("SELECT t.*, b.sku, b.title, c.uid, c.state, o.number, k.title kt, l.url, l.stock there FROM stock_tasks t JOIN books b ON b.id=t.book_id LEFT JOIN copies c ON c.id=t.copy_id LEFT JOIN orders o ON o.id=t.order_id JOIN channels k ON k.code=t.channel LEFT JOIN listings l ON l.channel=t.channel AND l.book_id=t.book_id WHERE t.done_at IS NULL ORDER BY CASE t.kind WHEN 'ask' THEN 0 WHEN 'remove' THEN 1 ELSE 2 END, t.id");

/** Насколько можно верить остатку этих книг прямо сейчас. Пустой список: всё в порядке, заказ подтверждается сам. */
export function doubts(bookIds) {
  const out = [];
  for (const id of new Set(bookIds)) for (const l of all('SELECT l.*, k.title kt, k.max_age_min FROM listings l JOIN channels k ON k.code=l.channel WHERE k.enabled=1 AND l.book_id=?', id)) {
    if (get("SELECT 1 FROM stock_tasks WHERE book_id=? AND channel=? AND kind='ask' AND done_at IS NULL", id, l.channel)) out.push({ book: id, why: `неизвестно, не продана ли книга на ${l.kt}` });
    else if (l.stock == null || l.seen_at < now() - l.max_age_min * 60e3) out.push({ book: id, why: l.seen_at ? `остаток на ${l.kt} сверялся слишком давно` : `остаток на ${l.kt} ещё не сверялся` });
  }
  return out;
}
/** Сверка с площадкой. items: [{sku, stock}]. at: когда площадка так считала; более старый список не перебивает новый.
    Ожидаем там: наши свободные экземпляры плюс занятые нашими заказами, но ещё не снятые там. */
export function sync(channel, items, { at = now(), create = true } = {}) {
  const k = get('SELECT * FROM channels WHERE code=?', channel); if (!k) throw new UserError('Неизвестная площадка ' + channel, 404); at = Math.min(at, now());
  const r = { changed: 0, unknown: [], sold: [], ask: [], more: [], old: 0 }, alert = [];
  tx(() => {
    for (const i of items) {
      const S = Number.isInteger(i?.stock) && i.stock >= 0 && i.stock < 10000 ? i.stock : null; if (S == null) continue; const sku = String(i.sku), b = get('SELECT id,sku,title FROM books WHERE sku=?', sku); if (!b) { r.unknown.push(sku); continue; }
      const l = get('SELECT * FROM listings WHERE channel=? AND book_id=?', channel, b.id); if (l && l.seen_at > at) { r.old++; continue; } if (!l && !create) continue;
      run('INSERT INTO listings(channel,book_id,url,stock,seen_at) VALUES(?,?,?,?,?) ON CONFLICT(channel,book_id) DO UPDATE SET stock=excluded.stock, seen_at=excluded.seen_at, url=coalesce(excluded.url,url)', channel, b.id, i.url ?? null, S, at);
      if (!k.enabled) continue;
      const av = free(b.id, 9999), rm = all("SELECT * FROM stock_tasks WHERE channel=? AND book_id=? AND kind='remove' AND done_at IS NULL ORDER BY id", channel, b.id); let miss = av.length + rm.length - S;
      if (miss < 0) { if (!get("SELECT 1 FROM stock_tasks WHERE channel=? AND book_id=? AND kind IN ('more','put_back') AND done_at IS NULL", channel, b.id) && S > 0) { r.more.push(sku); run("INSERT INTO stock_tasks(at,channel,book_id,kind) VALUES(?,?,?,'more')", now(), channel, b.id); } continue; }
      if (miss > 0) r.changed++; run("UPDATE stock_tasks SET done_at=?, done_by=?, result='сошлось' WHERE channel=? AND book_id=? AND kind='more' AND done_at IS NULL", now(), who(), channel, b.id);
      // Сначала те, что заняты нашими заказами: сняли мы сами или там купили, знает только человек.
      for (const t of rm) { if (miss <= 0) break; miss--; close(t, 'спросить'); task(channel, { id: t.copy_id, book_id: b.id }, t.order_id, 'ask'); run("UPDATE orders SET needs_check=1 WHERE id=? AND pay_status NOT IN ('paid','refunded')", t.order_id); r.ask.push(sku); alert.push(`№ ${sku}: занята нашим заказом, а на ${k.title} пропала. Проверьте, не купили ли её там.`); }
      for (const c of av.slice(0, Math.max(0, miss))) { move(c, 'sold', `продана на ${k.title}`, { order: null, channel }); r.sold.push(sku); }
    }
    run('UPDATE channels SET last_at=?, last_note=? WHERE code=?', now(), `получено ${items.length}, продано там ${r.sold.length}, спросить ${r.ask.length}`, channel);
  });
  if (alert.length) notifyOwner('Возможна двойная продажа', alert.slice(0, 20).join('\n')); return r;
}
/** Ответ человека на задачу. Возвращает номер заказа, который нужно отменить, если книгу купили на другой площадке. */
export function resolveTask(id, answer) {
  return tx(() => {
    const t = get('SELECT * FROM stock_tasks WHERE id=? AND done_at IS NULL', id); if (!t) throw new UserError('Эта задача уже закрыта', 409); const c = t.copy_id && get('SELECT * FROM copies WHERE id=?', t.copy_id), title = channelTitle(t.channel);
    if (t.kind === 'remove') { close(t, 'снята'); run('UPDATE listings SET stock=max(0,coalesce(stock,1)-1) WHERE channel=? AND book_id=?', t.channel, t.book_id); return null; }
    if (t.kind === 'put_back') { close(t, 'выставлена снова'); run('UPDATE listings SET stock=coalesce(stock,0)+1 WHERE channel=? AND book_id=?', t.channel, t.book_id); return null; }
    if (t.kind === 'more') { if (answer === 'add') { const n = get("SELECT count(*) n FROM copies WHERE book_id=? AND state='available'", t.book_id).n, s = get('SELECT stock s FROM listings WHERE channel=? AND book_id=?', t.channel, t.book_id)?.s ?? 0; addCopies(t.book_id, Math.max(0, Math.min(50, s - n)), `есть на ${title}`); } close(t, answer === 'add' ? 'добавлена у нас' : 'оставлено как есть'); return null; }
    if (answer === 'there') { close(t, 'продана там'); if (c?.state === 'withdrawn') { move(c, 'sold', `продана на ${title}`, { order: null, channel: t.channel }); return null; } return t.order_id; }
    close(t, 'сняли мы'); run("INSERT INTO stock_tasks(at,channel,book_id,copy_id,order_id,kind,done_at,done_by,result) VALUES(?,?,?,?,?,'remove',?,?,'снята')", now(), t.channel, t.book_id, t.copy_id, t.order_id, now(), who());
    if (c?.state === 'withdrawn') { move(c, 'available', 'проверено: на другой площадке не продана', { order: null }); task(t.channel, c, null, 'put_back'); }
    return null;
  });
}
/** Книгу занятого экземпляра купили на другой площадке: он уходит как проданный там, а не возвращается к нам. */
export function soldElsewhere(orderId, channel, copyId) { const c = get('SELECT * FROM copies WHERE id=?', copyId); if (c && c.order_id === orderId && canMove(c.state, 'sold')) move(c, 'sold', `продана на ${channelTitle(channel)}`, { order: null, channel }); }
/** Список для других площадок: что сейчас можно продавать. Другие системы читают его, а не ведут свой счёт. */
export const exportStock = () => all("SELECT b.sku, b.stock, b.price, (SELECT group_concat(uid) FROM copies WHERE book_id=b.id AND state='available') uids FROM books b WHERE b.status='published' ORDER BY b.id").map(r => ({ sku: r.sku, stock: r.stock, price: r.price, copies: r.uids ? r.uids.split(',') : [] }));
export const HOLD = { card: () => (+setting('hold_card_min') || 30) * 60e3, fresh: () => (+setting('hold_new_hours') || 48) * 3600e3, pay: () => (+setting('hold_pay_hours') || 24) * 3600e3 };
