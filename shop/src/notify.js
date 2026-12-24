import { cfg } from './config.js';
import { all, get, run, now, setting } from './db.js';

export const mailReady = () => !!(cfg.smtp.host && cfg.smtp.from);
export const tgReady = () => !!(cfg.tg.token && cfg.tg.chat);
function put(channel, addr, subject, body) { run('INSERT INTO outbox(channel,addr,subject,body,created_at) VALUES(?,?,?,?,?)', channel, addr, subject, body, now()); }

export function notifyBuyer(o, head, text) {
  if (!o.email) return;
  put('email', o.email, `${head}: заказ ${o.number}`, `Здравствуйте, ${o.name}!\n\n${text}\n\nСтраница заказа: ${cfg.base}/order/${o.token}\n\n${setting('shop_name', 'Геометрия Полки')}\n${setting('phone')}`);
}
/** Владельцу уходят только номер и сумма: телефоны и адреса покупателей в Telegram не отправляем. */
export function notifyOwner(subject, text) { if (cfg.tg.token) put('telegram', cfg.tg.chat, subject, `${subject}\n${text}\n${cfg.base}/admin/orders`); }

let mailer, busy = false;
export async function flush() {
  if (busy) return; busy = true;
  try {
    for (const m of all("SELECT * FROM outbox WHERE status='queued' AND tries<6 ORDER BY id LIMIT 20")) {
      if (m.channel === 'email' ? !mailReady() : !tgReady()) continue;
      try {
        if (m.channel === 'email') {
          mailer ||= (await import('nodemailer')).default.createTransport({ host: cfg.smtp.host, port: cfg.smtp.port, secure: cfg.smtp.port === 465, requireTLS: cfg.smtp.port !== 465, auth: cfg.smtp.user ? { user: cfg.smtp.user, pass: cfg.smtp.pass } : undefined });
          await mailer.sendMail({ from: cfg.smtp.from, to: m.addr, subject: m.subject, text: m.body });
        } else {
          const r = await fetch(`https://api.telegram.org/bot${cfg.tg.token}/sendMessage`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ chat_id: m.addr, text: m.body }), signal: AbortSignal.timeout(10e3) });
          if (!r.ok) throw new Error('Telegram ответил ' + r.status);
        }
        run("UPDATE outbox SET status='sent', sent_at=?, tries=tries+1, error='' WHERE id=?", now(), m.id);
      } catch (e) { run("UPDATE outbox SET tries=tries+1, error=?, status=CASE WHEN tries>=5 THEN 'failed' ELSE status END WHERE id=?", String(e.message).slice(0, 200), m.id); }
    }
  } finally { busy = false; }
}
export const outboxStats = () => get("SELECT sum(status='queued') q, sum(status='failed') f, sum(status='sent') s FROM outbox");
