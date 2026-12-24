import crypto from 'node:crypto';
import { cfg } from '../config.js';
import { all, get, run, now, setting, setSetting, tx } from '../db.js';
import { token, money, UserError } from '../util.js';
import { markPaid, markRefunded, total, event, setCardReady } from '../orders.js';
import { notifyOwner } from '../notify.js';
import { doubts } from '../stock.js';
import { recheck } from '../channels.js';
import * as fp from './freedompay.js';

const real = () => !!(cfg.freedom.id && cfg.freedom.key);
/** Учебный банк: только в тестовом режиме магазина. В рабочем режиме (SHOP_MODE=live) его нет совсем. */
export const sandbox = () => !cfg.live && !real();
export const cardReady = () => real() || sandbox(); setCardReady(cardReady);
const testKey = () => setting('sandbox_key') || (setSetting('sandbox_key', token(24)), setting('sandbox_key'));
const creds = () => real() ? cfg.freedom : { id: 'test', key: testKey() };
const provider = () => real() ? 'freedompay' : 'sandbox';

export async function start(order) {
  if (!cardReady()) throw new UserError('Оплата картой сейчас не подключена');
  if (order.pay_method !== 'card' || order.pay_status !== 'pending' || order.status === 'cancelled') throw new UserError('Этот заказ сейчас нельзя оплатить', 409);
  if (order.needs_check) throw new UserError('Сначала мы проверим, что книга на месте, и напишем вам', 409); const sum = total(order); if (sum == null) throw new UserError('Сначала мы сообщим стоимость доставки');
  const p = get("SELECT * FROM payments WHERE order_id=? AND status='created' AND provider=? AND amount=? ORDER BY id DESC", order.id, provider(), sum) || (() => {
    const id = run("INSERT INTO payments(order_id,provider,amount,status,created_at,updated_at) VALUES(?,?,?,'created',?,?)", order.id, provider(), sum, now(), now()).lastInsertRowid; return get('SELECT * FROM payments WHERE id=?', id); })();
  if (sandbox()) return `/test-bank/${p.id}-${ticket(p.id)}`;
  const life = Math.max(300, Math.min(86400, Math.floor(((order.reserve_until || now() + 86400e3) - now()) / 1000)));
  const r = await fp.init(cfg.freedom, { orderId: String(p.id), amount: sum, description: 'Заказ ' + order.number, lifetime: life, base: cfg.base, back: `${cfg.base}/order/${order.token}`, phone: order.phone, testing: !cfg.live });
  const u = new URL(r.pg_redirect_url); if (u.protocol !== 'https:' || !/(^|\.)freedompay\.kz$/.test(u.hostname)) throw new UserError('Банк вернул неизвестный адрес', 502);
  run('UPDATE payments SET ext_id=?, updated_at=? WHERE id=?', r.pg_payment_id, now(), p.id); return u.href;
}

const reply = (script, st, text) => fp.toXml(fp.signed(script, { pg_status: st, pg_description: text }, creds().key));
function lookup(script, f) {
  if (!fp.verify(script, f, creds().key)) return { bad: 'Неверная подпись' };
  const p = /^\d{1,12}$/.test(f.pg_order_id || '') && get('SELECT * FROM payments WHERE id=? AND provider=?', +f.pg_order_id, provider()); if (!p) return { bad: 'Платёж не найден' };
  if (Number(f.pg_amount) !== p.amount || (f.pg_currency && f.pg_currency !== 'KZT')) return { bad: 'Сумма не совпадает' };
  return { p, o: get('SELECT * FROM orders WHERE id=?', p.order_id) };
}
/** Банк спрашивает, можно ли принять оплату. */
export async function onCheck(f) {
  let { bad, p, o } = lookup('check', f); if (bad) return reply('check', bad === 'Неверная подпись' ? 'error' : 'rejected', bad);
  if (p.status === 'created') { await recheck(all('SELECT book_id FROM order_items WHERE order_id=?', o.id).map(i => i.book_id), 2500); o = get('SELECT * FROM orders WHERE id=?', o.id); } // последняя сверка с другой площадкой перед списанием
  return p.status === 'created' && o.status !== 'cancelled' && o.pay_status === 'pending' && !o.needs_check && p.amount === total(o) ? reply('check', 'ok', 'Можно платить') : reply('check', 'rejected', 'Заказ уже оплачен или отменён');
}
/** Банк сообщает итог. Подпись, номер платежа и сумма проверяются; повтор даёт тот же ответ и ничего не меняет. */
export function onResult(f) {
  const { bad, p, o } = lookup('result', f); if (bad) return { ok: false, xml: reply('result', 'error', bad) };
  const xml = (s, t) => ({ ok: true, xml: reply('result', s, t) });
  return tx(() => {
    if (p.status === 'paid' || p.status === 'refunded') return xml('ok', 'Оплата принята');
    if (f.pg_result !== '1') { if (f.pg_result === '0' && p.status === 'created') { run("UPDATE payments SET status='failed', updated_at=? WHERE id=?", now(), p.id); event(o.id, 'Оплата не прошла, можно попробовать ещё раз'); } return xml('ok', 'Принято'); }
    const wrong = p.amount !== total(o), twice = ['paid', 'refund_needed', 'refunded'].includes(o.pay_status);
    if ((wrong || twice) && f.pg_can_reject === '1') return xml('rejected', twice ? 'Заказ уже оплачен' : 'Сумма заказа изменилась');
    // Деньги уже списаны и отказаться нельзя: записываем платёж, чтобы он не потерялся, и зовём человека.
    if (wrong || twice) { run("UPDATE payments SET status='paid', ext_id=coalesce(?,ext_id), problem=?, updated_at=? WHERE id=?", f.pg_payment_id || null, twice ? 'вторая оплата того же заказа' : 'сумма не совпадает с заказом', now(), p.id); event(o.id, `Платёж ${money(p.amount)}: ${twice ? 'вторая оплата того же заказа' : 'сумма не совпадает с заказом'}, верните его`, false); notifyOwner(`Заказ ${o.number}: разберите платёж`, `${money(p.amount)}, ${twice ? 'оплачен дважды' : 'сумма изменилась после создания ссылки'}`); return xml('ok', 'Оплата принята'); }
    run("UPDATE payments SET status='paid', ext_id=coalesce(?,ext_id), updated_at=? WHERE id=?", f.pg_payment_id || null, now(), p.id);
    markPaid(o.id, p.amount, provider() === 'sandbox' ? 'тестовая оплата, деньги не списаны' : 'карта, Freedom Pay');
    return xml('ok', 'Оплата принята');
  });
}
const refunding = new Set();
/** Возврат по одному платежу, полностью или частью. Перед запросом к банку ставится отметка: если ответ не пришёл, повтор без проверки кабинета банка невозможен. */
export async function refundPayment(id, amount, { sure = false } = {}) {
  if (refunding.has(id)) throw new UserError('Возврат уже выполняется', 409); refunding.add(id); // двойное нажатие не вернёт деньги дважды
  try {
    const p = get("SELECT * FROM payments WHERE id=? AND status='paid'", id); if (!p) throw new UserError('Возвращать нечего', 409); const left = p.amount - p.refunded; amount ??= left;
    if (!(Number.isInteger(amount) && amount > 0 && amount <= left)) throw new UserError(`Вернуть можно не больше ${money(left)}`);
    if (p.refund_try && !sure) throw new UserError('Прошлый запрос на возврат остался без ответа. Посмотрите в кабинете банка, прошёл ли он, и выберите нужную кнопку в разделе «Оплата».', 409);
    if (p.provider === 'freedompay') { run('UPDATE payments SET refund_try=? WHERE id=?', amount, id); try { await fp.refund(cfg.freedom, p.ext_id, amount); } catch (e) { if (e.answered) run('UPDATE payments SET refund_try=NULL WHERE id=?', id); else run("UPDATE payments SET problem='банк не ответил на возврат' WHERE id=?", id); throw e; } }
    return refundDone(id, amount);
  } finally { refunding.delete(id); }
}
/** Записывает состоявшийся возврат. Зовётся и вручную, когда человек увидел его в кабинете банка. */
export function refundDone(id, amount) {
  return tx(() => { const p = get('SELECT * FROM payments WHERE id=?', id); amount ??= p.refund_try; if (!amount || p.refunded + amount > p.amount) throw new UserError('Возвращать нечего', 409); const all = p.refunded + amount === p.amount;
    run("UPDATE payments SET refunded=refunded+?, refund_try=NULL, problem=CASE WHEN ? THEN NULL ELSE problem END, status=CASE WHEN ? THEN 'refunded' ELSE status END, updated_at=? WHERE id=?", amount, all ? 1 : 0, all ? 1 : 0, now(), id); event(p.order_id, `Возвращено ${money(amount)}${all ? '' : ' (часть)'}`); return { ...p, all }; });
}
/** Возврат всех денег за заказ: у оплаты картой через банк, у остальных отметка, что деньги отданы. */
export async function refund(order) {
  order = get('SELECT * FROM orders WHERE id=?', order.id); if (!['paid', 'refund_needed'].includes(order.pay_status)) throw new UserError('Возвращать нечего', 409);
  const p = get("SELECT * FROM payments WHERE order_id=? AND status='paid' AND problem IS NULL ORDER BY id DESC", order.id) || get("SELECT * FROM payments WHERE order_id=? AND status='paid' ORDER BY id DESC", order.id);
  if (p) await refundPayment(p.id); markRefunded(order.id, p?.amount ?? total(order), !p ? 'вручную' : p.provider === 'sandbox' ? 'тестовый возврат' : 'карта, Freedom Pay', !!p);
}
export const problems = () => all("SELECT p.*, o.number FROM payments p JOIN orders o ON o.id=p.order_id WHERE p.problem IS NOT NULL OR p.refund_try IS NOT NULL ORDER BY p.id DESC");

// ---------- учебный банк ----------
const ticket = id => crypto.createHmac('sha256', testKey()).update('t' + id).digest('hex').slice(0, 20);
export function sandboxPayment(ref) { const [id, t] = String(ref).split('-'); if (!sandbox() || !/^\d+$/.test(id) || t !== ticket(id)) return null; return get('SELECT p.*, o.number, o.token FROM payments p JOIN orders o ON o.id=p.order_id WHERE p.id=?', +id); }
/** Шлёт магазину такой же подписанный ответ, какой прислал бы настоящий банк. */
export async function sandboxFinish(p, ok) {
  const ck = fp.fromXml((await (await fetch(`http://127.0.0.1:${cfg.port}/pay/freedom/check`, { method: 'POST', body: new URLSearchParams(fp.signed('check', { pg_order_id: p.id, pg_payment_id: 'T' + p.id, pg_amount: p.amount, pg_currency: 'KZT' }, testKey())) })).text())); if (ok && ck.pg_status !== 'ok') return false;
  const f = fp.signed('result', { pg_order_id: p.id, pg_payment_id: 'T' + p.id, pg_amount: p.amount, pg_currency: 'KZT', pg_result: ok ? 1 : 0, pg_can_reject: 1 }, testKey());
  const r = await fetch(`http://127.0.0.1:${cfg.port}/pay/freedom/result`, { method: 'POST', body: new URLSearchParams(f) }); return r.ok;
}
