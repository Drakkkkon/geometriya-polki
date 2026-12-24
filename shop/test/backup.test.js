// Полное восстановление магазина на «новом компьютере»: старая папка с данными удалена, есть только вторая копия.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs'; import path from 'node:path'; import os from 'node:os'; import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite'; import sharp from 'sharp';
import { boot, sh, Client } from './helpers.js';
let S, R; const M = fs.mkdtempSync(path.join(os.tmpdir(), 'gp-mirror-')); after(async () => { if (S && !S.gone) await S.stop(); await R?.stop(); });
const sha = f => crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');
test('вторая копия переносит базу и оригиналы, а из неё поднимается весь магазин', async () => {
  S = await boot({ BACKUP_MIRROR: M }); const A = new Client(S.base); await A.get('/admin/login'); await A.post('/admin/login', { _csrf: A.key(), login: 'admin', pass: 'parol-dlya-testa' }); await A.get('/admin'); const k = A.key();
  const d = new DatabaseSync(path.join(S.dir, 'shop.db')); d.exec("PRAGMA busy_timeout=5000; INSERT INTO delivery_methods(code,title,price,need_address,pos) VALUES('pickup','Самовывоз',0,0,0)"); const ids = [];
  for (let i = 0; i < 3; i++) { const r = await A.post('/admin/books/new', { _csrf: k, title: 'Книга ' + i, sku: 'B' + i, stock: '1', price: '4000', status: 'published' }), id = +/books\/(\d+)/.exec(r.headers.get('location'))[1]; ids.push(id); const p = await A.req(`/admin/api/photo?book=${id}&name=front.jpg`, { method: 'POST', body: await sharp({ create: { width: 700, height: 1000, channels: 3, background: { r: 40 * i, g: 80, b: 60 } } }).jpeg().toBuffer(), headers: { 'x-csrf': k, 'content-type': 'image/jpeg' } }); assert.ok(p.status < 400, p.t.slice(0, 300)); }
  const B = new Client(S.base); await B.get('/about'); const bk = B.key(); await B.json('/cart/add', { id: ids[0] }, { 'x-csrf': bk }); const o = await B.post('/checkout', { _csrf: bk, name: 'Тест Тестов', phone: '+7 700 000-00-01', delivery: 'pickup', pay: 'cash', agree: '1', idem: 'x1' }), token = /\/order\/([\w-]{32})/.exec(o.headers.get('location'))[1];
  const rows = d.prepare('SELECT original, sha, key FROM photos').all(); assert.equal(rows.length, 3); d.close();
  let r = await A.post('/admin/backups', { _csrf: k, do: 'mirror' }); assert.match(decodeURIComponent(r.headers.get('location')).replaceAll('+', ' '), /новых снимков 3/); for (const p of rows) assert.equal(sha(path.join(M, 'originals', p.original)), p.sha);
  // Испорченный на диске оригинал не затирает целый во второй папке.
  fs.appendFileSync(path.join(S.dir, 'originals', rows[1].original), 'мусор'); assert.match(await sh(['scripts/backup.js'], S.env), /Повреждены: .*B1/); assert.equal(sha(path.join(M, 'originals', rows[1].original)), rows[1].sha);
  await S.stop(); S.gone = true; fs.rmSync(S.dir, { recursive: true, force: true }); const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gp-new-'));
  const t = await sh(['scripts/restore.js', M], { ...S.env, DATA_DIR: dir, PORT: '1' }); assert.match(t, /книг 3, заказов 1/); assert.match(t, /заново сделано 3/);
  R = await boot({}, dir); const V = new Client(R.base); await V.get('/catalog'); assert.match(V.last.t, /Книга 1/); const src = /src="(\/media\/[^"]+)"/.exec(V.last.t)[1], im = await fetch(R.base + src); assert.equal(im.status, 200); assert.ok((await sharp(Buffer.from(await im.arrayBuffer())).metadata()).width > 100);
  B.base = R.base; await B.get('/order/' + token); assert.equal(B.last.status, 200, 'покупатель видит свой заказ и после переезда'); assert.match(B.last.t, /Книга 0/);
  await assert.rejects(sh(['scripts/restore.js', path.join(M, 'нет.db')], { ...S.env, DATA_DIR: dir, PORT: '1' }), /Нет файла/); const bad = path.join(M, 'backups', 'bad.db'); fs.writeFileSync(bad, 'не база'); await assert.rejects(sh(['scripts/restore.js', bad], { ...S.env, DATA_DIR: dir, PORT: '1' }), /повреждена/);
});
