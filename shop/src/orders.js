import crypto from 'node:crypto';
import { all, get, run, tx, now, bump, setting } from './db.js';
import { clip, phoneKz, emailOk, token, money, UserError, plural } from './util.js';
import { notifyBuyer, notifyOwner } from './notify.js';
import { dropFacets } from './catalog.js';
import * as st from './stock.js';
import { cfg } from './config.js';

export const STATUS = { new: 'Новый', confirmed: 'Подтверждён', packed: 'Собран', shipped: 'Отправлен', ready: 'Готов к выдаче', done: 'Выполнен', cancelled: 'Отменён' };
export const PAY_STATUS = { unpaid: 'Не оплачен', pending: 'Ждём оплату', paid: 'Оплачен', refund_needed: 'Нужен возврат', refunded: 'Деньги возвращены' };
export const PAY_METHOD = { card: 'Картой на сайте', kaspi: 'Счёт в Kaspi', cash: 'При получении в магазине' };
const NEXT = { new: ['confirmed', 'cancelled'], confirmed: ['packed', 'cancelled'], packed: ['shipped', 'ready', 'cancelled'], shipped: ['done', 'cancelled'], ready: ['done', 'cancelled'], done: [], cancelled: [] };
export const nextStatuses = s => NEXT[s] || [];
const OPEN_MAX = 3; // столько неоплаченных заказов может ждать у одного посетителя: иначе один человек занял бы все книги

// ---------- корзина ----------
export function cart(visitor) {
  const items = all(`SELECT c.qty, b.id,b.sku,b.slug,b.title,b.author_text author,b.price,b.stock,b.status,b.cover,b.color,b.h,b.w,b.t,b.volumes FROM cart_items c JOIN books b ON b.id=c.book_id WHERE c.visitor=? ORDER BY c.at`, visitor);
  for (const i of items) i.ok = i.status === 'published' && i.price != null && i.stock >= i.qty;
  return { items, total: items.reduce((n, i) => n + (i.ok ? i.price * i.qty : 0), 0), n: items.reduce((n, i) => n + i.qty, 0), ok: items.length > 0 && items.every(i => i.ok) };
}
export const cartCount = v => get('SELECT coalesce(sum(qty),0) n FROM cart_items WHERE visitor=?', v).n;
export function setQty(visitor, bookId, qty) {
  if (qty <= 0) return void run('DELETE FROM cart_items WHERE visitor=? AND book_id=?', visitor, bookId);
  const b = get('SELECT stock,status,price FROM books WHERE id=?', bookId);
  if (!b || b.status !== 'published') throw new UserError('Этой книги больше нет в каталоге', 404);
  if (b.price == null) throw new UserError('У книги пока нет цены. Напишите нам, и мы её назовём.');
  if (b.stock < 1) throw new UserError('Книга уже продана', 409);
  if (qty > b.stock) throw new UserError(b.stock === 1 ? 'Эта книга в одном экземпляре' : `В наличии только ${b.stock}`, 409);
  if (get('SELECT count(*) n FROM cart_items WHERE visitor=?', visitor).n >= 60) throw new UserError('В корзине уже 60 разных книг. Оформите этот заказ, потом соберите следующий.');
  run('INSERT INTO cart_items VALUES(?,?,?,?) ON CONFLICT(visitor,book_id) DO UPDATE SET qty=excluded.qty', visitor, bookId, qty, now()); bump('cart');
}

export const deliveries = (active = true) => all(`SELECT * FROM delivery_methods ${active ? 'WHERE active=1' : ''} ORDER BY pos`);
export function deliveryPrice(m, goods) { return m.price == null ? null : m.free_from != null && goods >= m.free_from ? 0 : m.price; }
export function payMethods() { return [...(cardReady() ? ['card'] : []), 'kaspi', 'cash'].filter(k => setting('pay_' + k, '1') === '1'); }
let cardReady = () => false; export const setCardReady = f => { cardReady = f; };

// ---------- создание заказа ----------
const orderNumber = () => { const d = new Date(now() + 5 * 3600e3).toISOString(); return `${d.slice(2, 4)}${d.slice(5, 7)}${d.slice(8, 10)}-${String(crypto.randomInt(0, 1e5)).padStart(5, '0')}`; };

/** Всё считается по базе: цены и суммы из браузера не принимаются. Экземпляр занимается в той же транзакции, поэтому двоим его не продать.
    Если остаток на другой площадке давно не сверялся, заказ принимается, но сам не подтверждается и к оплате картой не открывается. */
export function createOrder(visitor, f, lang = 'ru') {
  const name = clip(f.name, 120), phone = phoneKz(f.phone), email = clip(f.email, 200), errors = {};
  if (name.length < 2) errors.name = 'Напишите имя, чтобы мы знали, как к вам обращаться';
  if (!phone) errors.phone = 'Номер нужен полностью: +7 и ещё 10 цифр';
  if (email && !emailOk(email)) errors.email = 'Проверьте адрес почты';
  const m = get('SELECT * FROM delivery_methods WHERE code=? AND active=1', clip(f.delivery, 30)); if (!m) errors.delivery = 'Выберите, как получить книги';
  const city = clip(f.city, 100), address = clip(f.address, 300), postcode = clip(f.postcode, 12);
  if (m?.need_address) { if (city.length < 2) errors.city = 'Укажите город или село'; if (address.length < 5) errors.address = 'Укажите улицу, дом и квартиру'; }
  let pay = clip(f.pay, 20); if (!payMethods().includes(pay)) errors.pay = 'Выберите способ оплаты';
  if (pay === 'cash' && m && m.need_address) errors.pay = 'Оплата при получении есть только для самовывоза';
  if (f.agree !== '1') errors.agree = 'Без согласия мы не можем принять заказ';
  if (Object.keys(errors).length) { const e = new UserError('Проверьте отмеченные поля'); e.fields = errors; throw e; }
  const idem = visitor + ':' + clip(f.idem, 40);
  const order = tx(() => {
    const old = f.idem && get('SELECT * FROM orders WHERE idem=?', idem); if (old) return old; // повторное нажатие кнопки
    const c = cart(visitor); if (!c.items.length) throw new UserError('Корзина пуста');
    const seen = int0(f.total), open = (w, v) => get(`SELECT count(*) n FROM orders WHERE ${w}=? AND status='new' AND pay_status IN ('unpaid','pending')`, v).n;
    if (open('visitor', visitor) >= OPEN_MAX || open('phone', phone) >= OPEN_MAX * 2 * cfg.limitScale) throw new UserError('У вас уже есть неоплаченные заказы. Оплатите или отмените один из них, потом оформите новый.', 409);
    for (const i of c.items) {
      if (i.status !== 'published' || i.price == null) throw new UserError(`«${i.title}» больше не продаётся. Уберите её из корзины.`, 409);
      if (i.stock < i.qty) throw new UserError(`«${i.title}» только что купил другой читатель. Уберите её из корзины, остальное можно заказать.`, 409);
    }
    if (seen != null && seen !== c.total) { const e = new UserError('Цена изменилась, пока вы оформляли заказ. Проверьте сумму и подтвердите ещё раз.', 409); throw e; }
    const dp = deliveryPrice(m, c.total), t = now(); let number; do number = orderNumber(); while (get('SELECT 1 FROM orders WHERE number=?', number));
    const doubt = st.doubts(c.items.map(i => i.id)), holdCard = pay === 'card' && dp != null && !doubt.length;
    const id = Number(run(`INSERT INTO orders(number,token,visitor,idem,status,pay_status,pay_method,delivery,delivery_price,goods,name,phone,email,city,address,postcode,comment,reserve_until,needs_check,lang,created_at,updated_at)
      VALUES(?,?,?,?,'new',?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`, number, token(24), visitor, f.idem ? idem : null, holdCard ? 'pending' : 'unpaid', pay, m.code, dp, c.total, name, phone, email, city, address, postcode, clip(f.comment, 1000), t + (holdCard ? st.HOLD.card() : st.HOLD.fresh()), doubt.length ? 1 : 0, lang, t, t).lastInsertRowid);
    for (const i of c.items) { run('INSERT INTO order_items VALUES(?,?,?,?,?,?)', id, i.id, i.sku, i.title, i.price, i.qty); if (!st.hold(id, i.id, i.qty, holdCard ? 'awaiting_payment' : 'reserved', i.price)) throw new UserError(`«${i.title}» только что купил другой читатель. Уберите её из корзины, остальное можно заказать.`, 409); }
    run('DELETE FROM cart_items WHERE visitor=?', visitor); event(id, 'Заказ оформлен'); if (doubt.length) event(id, 'Нужно проверить наличие: ' + [...new Set(doubt.map(d => d.why))].join('; '), false); bump('orders'); bump('orders_sum', c.total);
    const o = get('SELECT * FROM orders WHERE id=?', id); o.fresh = true;
    notifyBuyer(o, 'Заказ принят', `Мы получили заказ ${number} на ${money(c.total)}. ${dp == null ? 'Стоимость доставки сообщим после сборки посылки.' : ''}${doubt.length ? ' Мы проверим, что книга на месте, и подтвердим заказ.' : ''}`);
    notifyOwner(`Новый заказ ${number}`, `${c.items.length} ${plural(c.items.length, 'книга', 'книги', 'книг')} на ${money(c.total)}\n${m.title}, ${PAY_METHOD[pay].toLowerCase()}${doubt.length ? '\nПроверьте наличие: остаток на другой площадке не сверен' : ''}`); return o;
  });
  dropFacets(); return order;
}
const int0 = v => /^\d{1,9}$/.test(String(v ?? '')) ? +v : null;

export const itemsOf = id => all('SELECT i.*, b.slug, b.cover, b.color, b.h, b.w FROM order_items i LEFT JOIN books b ON b.id=i.book_id WHERE i.order_id=?', id);
export const eventsOf = (id, admin) => all(`SELECT * FROM order_events WHERE order_id=? ${admin ? '' : 'AND public=1'} ORDER BY id`, id);
export const total = o => o.delivery_price == null ? null : o.goods + o.delivery_price;
export function event(id, text, pub = true) { run('INSERT INTO order_events(order_id,at,text,public) VALUES(?,?,?,?)', id, now(), text, pub ? 1 : 0); }
export const byToken = t => /^[\w-]{32}$/.test(t) ? get('SELECT * FROM orders WHERE token=?', t) : null;

function giveBack(o, shipped) { if (!o.stock_held) return; st.release(o.id, { shipped }); run('UPDATE orders SET stock_held=0 WHERE id=?', o.id); dropFacets(); }
/** Пробует снова занять книги под заказ, который был снят с резерва. */
function takeAgain(o) { if (!st.retake(o.id, 'paid')) return false; run('UPDATE orders SET stock_held=1 WHERE id=?', o.id); dropFacets(); return true; }
/** Человек посмотрел на полку: книга на месте. Заказ подтверждается, карта открывается к оплате. */
export function stockOk(o) {
  return tx(() => {
    o = get('SELECT * FROM orders WHERE id=?', o.id); if (!o.needs_check || o.status === 'cancelled') throw new UserError('Этот заказ уже проверен', 409);
    if (st.openTasks().some(t => t.kind === 'ask' && t.order_id === o.id)) throw new UserError('Сначала ответьте в разделе «Остатки», не купили ли книгу на другой площадке', 409);
    const card = o.pay_method === 'card' && o.delivery_price != null && ['unpaid', 'pending'].includes(o.pay_status);
    run('UPDATE orders SET needs_check=0, pay_status=?, reserve_until=?, updated_at=? WHERE id=?', card ? 'pending' : o.pay_status, ['unpaid', 'pending'].includes(o.pay_status) && o.status === 'new' ? now() + (card ? st.HOLD.pay() : st.HOLD.fresh()) : o.reserve_until, now(), o.id);
    if (card) st.moveOrder(o.id, 'awaiting_payment', 'наличие проверено'); event(o.id, 'Книги на месте'); o = get('SELECT * FROM orders WHERE id=?', o.id);
    notifyBuyer(o, 'Книги на месте', 'Мы проверили: книги вас ждут.' + (card ? ` Оплатить ${money(total(o))} можно на странице заказа.` : '')); return o;
  });
}

export function cancel(o, reason, by = 'buyer') {
  return tx(() => {
    o = get('SELECT * FROM orders WHERE id=?', o.id);
    if (o.status === 'cancelled') return o; if (!nextStatuses(o.status).includes('cancelled')) throw new UserError('Этот заказ уже нельзя отменить', 409);
    if (by === 'buyer' && !['new', 'confirmed'].includes(o.status)) throw new UserError('Заказ уже собран. Позвоните нам, и мы поможем с отменой.', 409);
    giveBack(o, o.status === 'shipped'); const ps = o.pay_status === 'paid' ? 'refund_needed' : o.pay_status === 'pending' ? 'unpaid' : o.pay_status;
    run("UPDATE orders SET status='cancelled', pay_status=?, reserve_until=NULL, needs_check=0, updated_at=? WHERE id=?", ps, now(), o.id); event(o.id, 'Заказ отменён' + (reason ? ': ' + reason : '')); bump('cancelled');
    o = get('SELECT * FROM orders WHERE id=?', o.id); notifyBuyer(o, 'Заказ отменён', reason || 'Заказ отменён, книги вернулись на полку.' + (ps === 'refund_needed' ? ' Деньги вернём на ту же карту.' : ''));
    if (by === 'buyer') notifyOwner(`Покупатель отменил заказ ${o.number}`, ps === 'refund_needed' ? 'Заказ был оплачен: нужен возврат.' : ''); return o;
  });
}
export function setStatus(o, s, { track } = {}) {
  if (s === 'cancelled') return cancel(o, 'магазин отменил заказ', 'admin');
  return tx(() => {
    o = get('SELECT * FROM orders WHERE id=?', o.id); if (!nextStatuses(o.status).includes(s)) throw new UserError(`Из состояния «${STATUS[o.status]}» нельзя перейти в «${STATUS[s] || s}»`);
    if (s === 'done' && o.pay_status !== 'paid') throw new UserError('Сначала отметьте, что деньги получены', 409); if (o.needs_check) throw new UserError('Сначала проверьте, что книга на месте', 409);
    if (track) run('UPDATE orders SET track=? WHERE id=?', clip(track, 60), o.id);
    run('UPDATE orders SET status=?, reserve_until=CASE WHEN pay_method=\'card\' THEN reserve_until ELSE NULL END, updated_at=? WHERE id=?', s, now(), o.id); if (s === 'done') st.moveOrder(o.id, 'sold', 'заказ выполнен'); event(o.id, STATUS[s] + (track ? `, номер отправления ${clip(track, 60)}` : ''));
    o = get('SELECT * FROM orders WHERE id=?', o.id); notifyBuyer(o, STATUS[s], { confirmed: 'Мы проверили книги и готовим заказ.', packed: 'Книги упакованы.', shipped: 'Посылка в пути.' + (o.track ? ' Номер отправления: ' + o.track : ''), ready: 'Заказ можно забирать.', done: 'Спасибо за покупку.' }[s]); return o;
  });
}
export function setDeliveryPrice(o, price) {
  return tx(() => {
    o = get('SELECT * FROM orders WHERE id=?', o.id); if (['paid', 'refund_needed', 'refunded'].includes(o.pay_status)) throw new UserError('Заказ уже оплачен: сумму менять нельзя');
    const card = o.pay_method === 'card' && !o.needs_check; run('UPDATE orders SET delivery_price=?, pay_status=?, reserve_until=?, updated_at=? WHERE id=?', price, card ? 'pending' : o.pay_status, card ? now() + st.HOLD.pay() : o.reserve_until, now(), o.id); if (card) st.moveOrder(o.id, 'awaiting_payment', 'назначена цена доставки');
    event(o.id, `Доставка: ${money(price)}. Всего к оплате ${money(o.goods + price)}`); o = get('SELECT * FROM orders WHERE id=?', o.id);
    notifyBuyer(o, 'Стоимость доставки', `Доставка стоит ${money(price)}, всего ${money(o.goods + price)}.` + (o.pay_method === 'card' ? ' Оплатить можно на странице заказа.' : '')); return o;
  });
}

/** Единственное место, где заказ становится оплаченным. Повторный вызов безвреден. */
export function markPaid(orderId, amount, how) {
  return tx(() => {
    const o = get('SELECT * FROM orders WHERE id=?', orderId); if (!o) throw new UserError('Заказ не найден', 404);
    if (['paid', 'refunded', 'refund_needed'].includes(o.pay_status)) return { order: o, repeat: true };
    if (o.needs_check && o.status !== 'cancelled') event(o.id, 'Оплата пришла раньше проверки наличия: проверьте полку', false); if (amount !== total(o)) throw new UserError('Сумма оплаты не совпадает с суммой заказа', 409);
    let ps = 'paid', msg = `Оплачено ${money(amount)} (${how})`;
    if (o.status === 'cancelled') { if (o.stock_held || takeAgain(o)) { run("UPDATE orders SET status='new' WHERE id=?", o.id); msg += '. Заказ восстановлен'; } else { ps = 'refund_needed'; msg += '. Книга уже продана, деньги нужно вернуть'; } }
    if (ps === 'paid') st.moveOrder(o.id, 'paid', 'оплата получена'); run('UPDATE orders SET pay_status=?, reserve_until=NULL, updated_at=? WHERE id=?', ps, now(), o.id); event(o.id, msg); bump('paid_sum', amount);
    const n = get('SELECT * FROM orders WHERE id=?', o.id); notifyBuyer(n, ps === 'paid' ? 'Оплата получена' : 'Вернём оплату', ps === 'paid' ? `Получили ${money(amount)}. Готовим заказ.` : 'Оплата пришла после отмены, а книга уже продана. Мы вернём деньги.');
    notifyOwner(`Заказ ${n.number}: ${PAY_STATUS[ps].toLowerCase()}`, msg); return { order: n };
  });
}
export function markRefunded(orderId, amount, how, quiet) {
  tx(() => { const o = get('SELECT * FROM orders WHERE id=?', orderId); if (!['paid', 'refund_needed'].includes(o.pay_status)) throw new UserError('Возвращать нечего'); run("UPDATE orders SET pay_status='refunded', updated_at=? WHERE id=?", now(), orderId); if (!quiet) event(orderId, `Возвращено ${money(amount)} (${how})`); notifyBuyer(get('SELECT * FROM orders WHERE id=?', orderId), 'Деньги возвращены', `Мы вернули ${money(amount)}.`); });
}
/** Снимает резерв: карточные заказы без оплаты и новые заказы, которые никто не подтвердил. */
export function releaseExpired() {
  const list = all("SELECT * FROM orders WHERE reserve_until IS NOT NULL AND reserve_until<? AND pay_status IN ('pending','unpaid') AND status<>'cancelled'", now()); let n = 0;
  for (const o of list) try { cancel(o, o.pay_status === 'pending' ? 'оплата не поступила вовремя' : 'заказ не подтверждён вовремя', 'system'); n++; } catch (e) { console.error('Снятие резерва', o.number, e.message); } return n;
}

// ---------- возврат книги после выдачи ----------
export const RETURN = { asked: 'Покупатель хочет вернуть', received: 'Книга у нас', closed: 'Закрыт', refused: 'Отказано' };
export function askReturn(o, copyId, reason) {
  return tx(() => {
    const c = get("SELECT * FROM copies WHERE id=? AND order_id=? AND state='sold'", copyId, o.id); if (!c) throw new UserError('Эту книгу нельзя вернуть по этому заказу', 409);
    if (get("SELECT 1 FROM returns WHERE copy_id=? AND order_id=? AND state IN ('asked','received')", c.id, o.id)) throw new UserError('Возврат этой книги уже оформляется', 409);
    const price = c.price ?? get('SELECT price FROM order_items WHERE order_id=? AND book_id=?', o.id, c.book_id)?.price ?? 0, id = run('INSERT INTO returns(order_id,copy_id,reason,amount,created_at,updated_at) VALUES(?,?,?,?,?,?)', o.id, c.id, clip(reason, 500), price, now(), now()).lastInsertRowid; event(o.id, 'Оформлен возврат книги'); return Number(id);
  });
}
/** received: книга приехала; stock / off: снова в продажу или снята; refused: возврат отклонён. */
export function stepReturn(id, act) {
  return tx(() => {
    const t = get('SELECT * FROM returns WHERE id=?', id); if (!t) throw new UserError('Возврат не найден', 404); const c = get('SELECT * FROM copies WHERE id=?', t.copy_id), set = s => run('UPDATE returns SET state=?, updated_at=? WHERE id=?', s, now(), id);
    if (act === 'received' && t.state === 'asked') { st.move(c, 'returned', 'возврат покупателя'); set('received'); event(t.order_id, 'Книга вернулась в магазин'); }
    else if (act === 'refused' && t.state === 'asked') { set('refused'); event(t.order_id, 'В возврате отказано'); }
    else if ((act === 'stock' || act === 'off') && t.state === 'received') { st.move(c, act === 'stock' ? 'available' : 'withdrawn', act === 'stock' ? 'после возврата снова в продаже' : 'после возврата снята с продажи', { order: null }); set('closed'); }
    else throw new UserError('Сейчас так сделать нельзя', 409); dropFacets(); return t;
  });
}
export const returnsOf = id => all('SELECT r.*, c.uid, c.state cstate, b.title, b.sku FROM returns r JOIN copies c ON c.id=r.copy_id JOIN books b ON b.id=c.book_id WHERE r.order_id=? ORDER BY r.id', id);
