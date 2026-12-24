import crypto from 'node:crypto';
import { same, token, UserError } from '../util.js';

/* Freedom Pay (Казахстан), Merchant API.
   Документация: freedompay.kz/docs-en/merchant-api. Подпись pg_sig: md5 от строки
   «имя скрипта;значения полей по алфавиту их имён;секретный ключ». */
export const API = 'https://api.freedompay.kz/';
export function sign(script, fields, secret) {
  const v = Object.keys(fields).filter(k => k !== 'pg_sig').sort().map(k => String(fields[k] ?? ''));
  return crypto.createHash('md5').update([script, ...v, secret].join(';'), 'utf8').digest('hex');
}
export const verify = (script, fields, secret) => !!secret && typeof fields.pg_sig === 'string' && same(fields.pg_sig.toLowerCase(), sign(script, fields, secret));
export function signed(script, fields, secret) { const f = { ...fields, pg_salt: token(12).replace(/[^a-zA-Z0-9]/g, 'x') }; f.pg_sig = sign(script, f, secret); return f; }

const x = s => String(s).replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
export const toXml = f => '<?xml version="1.0" encoding="utf-8"?>\n<response>' + Object.entries(f).map(([k, v]) => `<${k}>${x(v)}</${k}>`).join('') + '</response>';
export function fromXml(s) { const o = {}; for (const m of String(s).matchAll(/<(pg_\w+)>([^<]*)<\/\1>/g)) o[m[1]] = m[2].replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#0?39;/g, "'").replace(/&amp;/g, '&'); return o; }

async function call(script, fields, { id, key }) {
  const f = signed(script, { pg_merchant_id: id, ...fields }, key); let r;
  try { r = await fetch(API + script, { method: 'POST', body: new URLSearchParams(f), signal: AbortSignal.timeout(15e3) }); } catch { throw new UserError('Банк не отвечает. Попробуйте ещё раз через минуту.', 502); }
  const o = fromXml(await r.text()); if (o.pg_status !== 'ok') { const e = new UserError('Банк отклонил запрос: ' + (o.pg_error_description || o.pg_description || r.status), 502); e.answered = o.pg_status === 'error'; throw e; }
  // У ответа вложенные блоки (список возвратов) в подпись входят рекурсивно; простые ответы проверяем полностью.
  if (o.pg_sig && script === 'init_payment.php' && !verify(script, o, key)) throw new UserError('Ответ банка не прошёл проверку подписи', 502);
  return o;
}
export const init = (cfg, p) => call('init_payment.php', { pg_order_id: p.orderId, pg_amount: p.amount, pg_currency: 'KZT', pg_description: p.description, pg_lifetime: p.lifetime, pg_language: 'ru', pg_request_method: 'POST',
  pg_result_url: p.base + '/pay/freedom/result', pg_check_url: p.base + '/pay/freedom/check', pg_success_url: p.back, pg_failure_url: p.back, pg_success_url_method: 'GET', pg_failure_url_method: 'GET', pg_user_phone: p.phone.replace(/\D/g, ''), ...(p.testing ? { pg_testing_mode: 1 } : {}) }, cfg);
export const status = (cfg, extId) => call('get_status3.php', { pg_payment_id: extId }, cfg);
export const refund = (cfg, extId, amount) => call('revoke.php', { pg_payment_id: extId, pg_refund_amount: amount }, cfg);
