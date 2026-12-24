import crypto from 'node:crypto';
import { cfg } from '../config.js';
import { get, run, now, setting, setSetting, tx } from '../db.js';
import { token, UserError } from '../util.js';
import { markPaid, markRefunded, total, event, setCardReady } from '../orders.js';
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
  const sum = total(order); if (sum == null) throw new UserError('Сначала мы сообщим стоимость доставки');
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
export function onCheck(f) {
  const { bad, p, o } = lookup('check', f); if (bad) return reply('check', bad === 'Неверная подпись' ? 'error' : 'rejected', bad);
  return p.status === 'created' && o.status !== 'cancelled' && o.pay_status === 'pending' ? reply('check', 'ok', 'Можно платить') : reply('check', 'rejected', 'Заказ уже оплачен или отменён');
}
/** Банк сообщает итог. Подпись, номер платежа и сумма проверяются; повтор даёт тот же ответ и ничего не меняет. */
export function onResult(f) {
  const { bad, p, o } = lookup('result', f); if (bad) return { ok: false, xml: reply('result', 'error', bad) };
  const xml = (s, t) => ({ ok: true, xml: reply('result', s, t) });
  return tx(() => {
    if (p.status === 'paid' || p.status === 'refunded') return xml('ok', 'Оплата принята');
    if (f.pg_result !== '1') { if (f.pg_result === '0' && p.status === 'created') { run("UPDATE payments SET status='failed', updated_at=? WHERE id=?", now(), p.id); event(o.id, 'Оплата не прошла, можно попробовать ещё раз'); } return xml('ok', 'Принято'); }
    if (p.amount !== total(o)) return xml(f.pg_can_reject === '1' ? 'rejected' : 'ok', 'Сумма заказа изменилась');
    if (['paid', 'refund_needed'].includes(o.pay_status) && f.pg_can_reject === '1') return xml('rejected', 'Заказ уже оплачен');
    run("UPDATE payments SET status='paid', ext_id=coalesce(?,ext_id), updated_at=? WHERE id=?", f.pg_payment_id || null, now(), p.id);
    const r = markPaid(o.id, p.amount, provider() === 'sandbox' ? 'тестовая оплата, деньги не списаны' : 'карта, Freedom Pay');
    if (r.repeat) event(o.id, 'Вторая оплата того же заказа: проверьте кабинет банка и верните лишнее', false);
    return xml('ok', 'Оплата принята');
  });
}
const refunding = new Set();
export async function refund(order) {
  if (refunding.has(order.id)) throw new UserError('Возврат уже выполняется', 409); refunding.add(order.id); // двойное нажатие не вернёт деньги дважды
  try { await doRefund(get('SELECT * FROM orders WHERE id=?', order.id)); } finally { refunding.delete(order.id); }
}
async function doRefund(order) {
  if (!['paid', 'refund_needed'].includes(order.pay_status)) throw new UserError('Возвращать нечего', 409);
  const p = get("SELECT * FROM payments WHERE order_id=? AND status='paid' ORDER BY id DESC", order.id);
  if (p?.provider === 'freedompay') { await fp.refund(cfg.freedom, p.ext_id, p.amount); }
  if (p) run("UPDATE payments SET status='refunded', updated_at=? WHERE id=?", now(), p.id);
  markRefunded(order.id, p?.amount ?? total(order), !p ? 'вручную' : p.provider === 'sandbox' ? 'тестовый возврат' : 'карта, Freedom Pay');
}

// ---------- учебный банк ----------
const ticket = id => crypto.createHmac('sha256', testKey()).update('t' + id).digest('hex').slice(0, 20);
export function sandboxPayment(ref) { const [id, t] = String(ref).split('-'); if (!sandbox() || !/^\d+$/.test(id) || t !== ticket(id)) return null; return get('SELECT p.*, o.number, o.token FROM payments p JOIN orders o ON o.id=p.order_id WHERE p.id=?', +id); }
/** Шлёт магазину такой же подписанный ответ, какой прислал бы настоящий банк. */
export async function sandboxFinish(p, ok) {
  const f = fp.signed('result', { pg_order_id: p.id, pg_payment_id: 'T' + p.id, pg_amount: p.amount, pg_currency: 'KZT', pg_result: ok ? 1 : 0, pg_can_reject: 1 }, testKey());
  const r = await fetch(`http://127.0.0.1:${cfg.port}/pay/freedom/result`, { method: 'POST', body: new URLSearchParams(f) }); return r.ok;
}
