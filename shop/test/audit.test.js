// Ошибки, найденные при независимой проверке 2.0. Каждая проверка падала на 2.0.0-beta.1 и должна проходить с 2.1.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs'; import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import sharp from 'sharp';
import { boot, sh, Client } from './helpers.js';
import { signed, fromXml } from '../src/payments/freedompay.js';

let S, A, akey, H; const db = f => { const d = new DatabaseSync(path.join(S.dir, 'shop.db')); d.exec('PRAGMA busy_timeout=5000'); try { return f(d); } finally { d.close(); } }, one = (q, ...p) => db(d => d.prepare(q).get(...p));
const book = async o => { const r = await A.post('/admin/books/new', { _csrf: akey, title: 'Учебная книга', sku: 'A' + Math.random().toString(36).slice(2, 8), stock: '1', price: '5000', status: 'published', ...o }); assert.equal(r.status, 303, r.t.slice(0, 400)); return +/books\/(\d+)/.exec(r.headers.get('location'))[1]; };
const form = (o = {}) => ({ name: 'Тест Тестов', phone: '+7 700 000-00-01', email: '', delivery: 'pickup', pay: 'cash', agree: '1', idem: Math.random().toString(36).slice(2), ...o });
async function buyer(...ids) { const c = new Client(S.base); await c.get('/about'); c.k = c.key(); for (const id of ids) c.add = await c.json('/cart/add', { id }, { 'x-csrf': c.k }); return c; }
const order = async (c, o) => { const r = await c.post('/checkout', { _csrf: c.k, ...form(o) }); return one('SELECT * FROM orders ORDER BY id DESC LIMIT 1'); };
const stock = id => one('SELECT stock s FROM books WHERE id=?', id).s, sku = id => one('SELECT sku s FROM books WHERE id=?', id).s;
const bank = (f, script = 'result') => new Client(S.base).post('/pay/freedom/' + script, signed(script, f, one("SELECT value v FROM settings WHERE key='sandbox_key'").v));
const sync = (items, o = {}) => new Client(S.base).json('/api/import/v1/stock', { items, ...o }, H);
const expire = async id => { db(d => d.prepare('UPDATE orders SET reserve_until=1 WHERE id=?').run(id)); await sh(['--input-type=module', '-e', "const o=await import('./src/orders.js');o.releaseExpired();process.exit(0)"], S.env); };

before(async () => {
  S = await boot(); db(d => d.exec("INSERT INTO delivery_methods(code,title,price,need_address,pos) VALUES('pickup','Самовывоз',0,0,0),('courier','Курьер',1500,1,1),('kazpost','Казпочта',NULL,1,2); INSERT INTO settings VALUES('shop_name','Тест') ON CONFLICT DO NOTHING;"));
  await S.stop(); await S.restart(); A = new Client(S.base); await A.get('/admin/login'); await A.post('/admin/login', { _csrf: A.key(), login: 'admin', pass: 'parol-dlya-testa' }); await A.get('/admin'); akey = A.key();
  H = { authorization: 'Bearer ' + /<code>([^<]+)/.exec((await A.post('/admin/import/key', { _csrf: akey })).t)[1] };
});
after(() => S?.stop());

test('1. открытая до продажи таблица админки не возвращает проданную книгу в продажу', async () => {
  const id = await book({}), page = (await A.get('/admin/books')).t; assert.match(page, new RegExp(`name="id\\[\\]" value="${id}"`)); await order(await buyer(id)); assert.equal(stock(id), 0);
  const was = [...page.matchAll(/name="(was\[\])" value="([^"]*)"/g)], ids = [...page.matchAll(/name="id\[\]" value="(\d+)"/g)].map(m => +m[1]); const p = new URLSearchParams({ _csrf: akey, do: 'save' }); p.append('id[]', id); p.append('price[]', '5500'); p.append('stock[]', '1'); p.append('status[]', 'published'); p.append('cat[]', ''); if (was.length) p.append('was[]', was[ids.indexOf(id)][2]);
  await A.req('/admin/books/bulk', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: p }); assert.equal(stock(id), 0, 'проданная книга снова в продаже'); assert.equal(one('SELECT price p FROM books WHERE id=?', id).p, 5500, 'цена при этом меняется');
});
test('2. открытая до продажи карточка админки не возвращает проданную книгу', async () => {
  const id = await book({}), pg = (await A.get('/admin/books/' + id)).t; await order(await buyer(id)); const w = /name="was_stock" value="(\d+)"/.exec(pg)?.[1]; await A.post('/admin/books/' + id, { _csrf: akey, sku: sku(id), title: 'Новое название', price: '5000', stock: '1', status: 'published', ...(w ? { was_stock: w } : {}) }); assert.equal(stock(id), 0);
});
test('3. список остатков с другой площадки, где о нашей продаже ещё не знают, не возвращает книгу', async () => { const id = await book({}); await order(await buyer(id)); assert.equal((await sync([{ sku: sku(id), stock: 1 }])).status, 200); assert.equal(stock(id), 0); });
test('4. книга продана на другой площадке, пока у нас был резерв: после снятия резерва она не продаётся снова', async () => { const id = await book({}); await sync([{ sku: sku(id), stock: 1 }]); const o = await order(await buyer(id), { pay: 'card' }); assert.equal(o.pay_status, 'pending'); await sync([{ sku: sku(id), stock: 0 }]); await expire(o.id); assert.equal(one('SELECT status s FROM orders WHERE id=?', o.id).s, 'cancelled'); assert.equal(stock(id), 0); });
test('5. оплата по старой ссылке после изменения доставки: банк получает отказ, а пришедшие деньги видны', async () => {
  const id = await book({}), c = await buyer(id), o = await order(c, { pay: 'card', delivery: 'courier', city: 'Алматы', address: 'ул. Тестовая, 1' }), p = one('SELECT * FROM payments WHERE order_id=?', o.id), f = { pg_order_id: p.id, pg_payment_id: 'Z' + p.id, pg_amount: p.amount, pg_currency: 'KZT', pg_result: 1 };
  await A.post(`/admin/orders/${o.id}/delivery`, { _csrf: akey, price: '2500' }); assert.equal(fromXml((await bank(f, 'check')).t).pg_status, 'rejected'); await bank({ ...f, pg_can_reject: 0 }); assert.equal(one('SELECT status s FROM payments WHERE id=?', p.id).s, 'paid', 'списанные деньги потеряны из виду'); assert.match((await A.get('/admin')).t, /платеж/i);
});
test('6. вторая оплата того же заказа: лишние деньги можно вернуть отдельно, заказ остаётся оплаченным', async () => {
  const id = await book({}), o = await order(await buyer(id), { pay: 'card' }), p = one('SELECT * FROM payments WHERE order_id=?', o.id), f = { pg_order_id: p.id, pg_payment_id: 'Y1', pg_amount: p.amount, pg_currency: 'KZT', pg_result: 1 }; await bank(f);
  const p2 = db(d => d.prepare("INSERT INTO payments(order_id,provider,amount,status,created_at,updated_at) VALUES(?,'sandbox',?,'created',1,1)").run(o.id, p.amount).lastInsertRowid); await bank({ ...f, pg_order_id: p2, pg_payment_id: 'Y2', pg_can_reject: 0 }); await A.post(`/admin/payments/${p2}/refund`, { _csrf: akey }); assert.equal(one('SELECT status s FROM payments WHERE id=?', p2).s, 'refunded'); assert.equal(one('SELECT status s FROM payments WHERE id=?', p.id).s, 'paid'); assert.equal(one('SELECT pay_status s FROM orders WHERE id=?', o.id).s, 'paid');
});
test('7. отмена уже отправленной посылки не выставляет книгу на продажу, пока она в дороге', async () => { const id = await book({}), o = await order(await buyer(id), { pay: 'kaspi', delivery: 'courier', city: 'Алматы', address: 'ул. Тестовая, 1' }); for (const s of ['confirmed', 'packed', 'shipped', 'cancelled']) await A.post(`/admin/orders/${o.id}/status`, { _csrf: akey, status: s }); assert.equal(one('SELECT status s FROM orders WHERE id=?', o.id).s, 'cancelled'); assert.equal(stock(id), 0); });
test('8. один посетитель не может без оплаты занять весь магазин', async () => { const ids = []; for (let i = 0; i < 6; i++) ids.push(await book({})); const c = await buyer(); for (const id of ids) { await c.json('/cart/add', { id }, { 'x-csrf': c.k }); await order(c); } assert.ok(ids.filter(id => stock(id) === 0).length <= 3); });
test('9. неподтверждённый заказ без оплаты и карточный заказ после цены доставки не держат книгу вечно', async () => {
  const a = await order(await buyer(await book({})), { phone: '87010000009' }); assert.ok(a.reserve_until > Date.now()); const b = await order(await buyer(await book({})), { phone: '87010000010', pay: 'card', delivery: 'kazpost', city: 'Астана', address: 'ул. Тестовая, 2' }); await A.post(`/admin/orders/${b.id}/delivery`, { _csrf: akey, price: '2000' }); assert.ok(one('SELECT reserve_until r FROM orders WHERE id=?', b.id).r > Date.now());
});
test('10. номер книги «..» не выводит файлы из папки оригиналов', async () => { const r = await A.post('/admin/books/new', { _csrf: akey, title: 'Путь', sku: '..', stock: '1', status: 'draft' }); assert.equal(r.status, 400); assert.equal((await A.post('/admin/books/new', { _csrf: akey, title: 'Путь', sku: 'CON', stock: '1', status: 'draft' })).status, 400); });
test('11. тестовый магазин просит поисковики не брать и картинки', async () => { const id = await book({}), ph = JSON.parse((await A.req(`/admin/api/photo?book=${id}&name=a.jpg`, { method: 'POST', headers: { 'x-csrf': akey, accept: 'application/json' }, body: await sharp({ create: { width: 300, height: 400, channels: 3, background: '#345' } }).jpeg().toBuffer() })).t); assert.match((await fetch(`${S.base}/media/${ph.key.slice(0, 2)}/${ph.key}-200.webp`)).headers.get('x-robots-tag') || '', /noindex/); });
