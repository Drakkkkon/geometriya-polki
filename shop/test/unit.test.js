import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import os from 'node:os'; import fs from 'node:fs'; import path from 'node:path';
import { record, isbns, describe } from '../src/biblio.js';
process.env.NO_ENV_FILE = '1'; process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'gp-unit-'));
const u = await import('../src/util.js'), fp = await import('../src/payments/freedompay.js'), tb = await import('../src/table.js'), { ftsQuery } = await import('../src/catalog.js'), { kindOf, skuOf } = await import('../src/importer.js'), { guess } = await import('../src/ocr.js');

test('вставки в HTML экранируются', () => { assert.equal(String(u.html`<p title="${'"><script>'}">${'<b>'}${['<', u.raw('<i>')]}</p>`), '<p title="&quot;&gt;&lt;script&gt;">&lt;b&gt;&lt;<i></p>'); assert.ok(!String(u.jsonSafe({ a: '</script>' })).includes('</script>')); });
test('ISBN: контрольная цифра и перевод из 10 в 13', () => { assert.equal(u.isbn13('978-5-17-090335-8'), null); assert.equal(u.isbn13('5-17-005590-9'), null); assert.equal(u.isbn13('0-306-40615-2'), '9780306406157'); assert.equal(u.isbn13('978-0-306-40615-7'), '9780306406157'); assert.equal(u.isbn13('123'), null); });
test('телефоны Казахстана', () => { for (const p of ['+7 700 123-45-67', '87001234567', '7001234567', '7 (700) 123 45 67']) assert.equal(u.phoneKz(p), '+77001234567'); assert.equal(u.phoneKz('12345'), null); assert.equal(u.phoneKz('+1 212 555 01 99 00'), null); });
test('числа из форм: без минусов, дробей и экспонент', () => { for (const v of ['-1', '1.5', '1e3', 'NaN', '', '99999999999', '0x10']) assert.equal(u.int(v), null); assert.equal(u.int('12 000'), 12000); });
test('упрощённая латиница сводит разные написания к одному', () => { for (const l of [['Чехов', 'Chekhov', 'Chehov'], ['Абай', 'Abay', 'Abai'], ['Нұрпейісов', 'Nurpeisov', 'Нурпеисов'], ['Жамбыл', 'Jambyl', 'Zhambyl'], ['Есенин', 'Yesenin', 'Esenin'], ['Қазақ', 'Qazaq', 'Kazak'], ['Щедрин', 'Shchedrin', 'Schedrin']]) assert.equal(new Set(l.map(u.latin)).size, 1, l.join() + ' → ' + l.map(u.latin)); });
test('адреса страниц', () => { assert.equal(u.slugify('Соғады жүрек. Екі томдық'), 'sogady-zhurek-eki-tomdyk'); assert.equal(u.slugify('Щука & ёж'), 'schuka-ezh'); });
test('поисковый запрос не может сломать FTS', () => { for (const q of ['а" OR 1=1 --', 'NEAR(а b)', 'title:x', '^a', "'; DROP"]) for (const m of ftsQuery(q).split(/ AND | OR /)) assert.match(m, /^\(?(alt:)?"[\p{L}\p{N},.;'\[\]`]+"\*\)?$/u, m); assert.equal(ftsQuery('***'), null); assert.match(ftsQuery('Ёжик'), /^\("ежик"\*/); });
test('подпись Freedom Pay: имя скрипта, поля по алфавиту, ключ', () => {
  const f = { pg_salt: 'some random string', pg_order_id: '23', pg_merchant_id: '1', pg_amount: '25', pg_description: 'test' };
  assert.equal(fp.sign('init_payment.php', f, 'KEY'), crypto.createHash('md5').update('init_payment.php;25;test;1;23;some random string;KEY').digest('hex')); // порядок из документации банка
  const s = fp.signed('result', f, 'KEY'); assert.ok(fp.verify('result', s, 'KEY')); assert.ok(!fp.verify('result', { ...s, pg_amount: '1' }, 'KEY')); assert.ok(!fp.verify('result', s, 'OTHER')); assert.ok(!fp.verify('check', s, 'KEY')); assert.ok(!fp.verify('result', f, 'KEY')); assert.ok(!fp.verify('result', s, ''));
  assert.deepEqual(fp.fromXml(fp.toXml({ pg_status: 'ok', pg_description: 'a<b>&' })), { pg_status: 'ok', pg_description: 'a<b>&' });
});
test('таблица: запись, чтение, столбцы владельца', async () => {
  const buf = await tb.writeXlsx('Лист', [['Код книги', 'Автор', 'Название', 'Год', 'Цена', 'Количество на складе', 'Высота (Длина)', 'Корешок', 'Состояние', 'Состояние - примечание', 'Кол-во страниц', 'Переплет'], [15217, 'Абай; Ауэзов', 'Путь <Абая>', 1995, 7000, 1, 240, 40, 'Удовл', 'Надпись', 720, 'Твердый']]);
  const [s] = await tb.readTable(buf, 'a.xlsx'), d = tb.detect(s.rows), { d: b, warn } = tb.toBook(s.rows[1], d.map, []);
  assert.deepEqual(b, { sku: '15217', title: 'Путь <Абая>', authors: ['Абай', 'Ауэзов'], year: 1995, price: 7000, stock: 1, pages: 720, binding: 'hard', cond: 'Удовлетворительное', defects: 'Надпись', h: 240, t: 40 }); assert.equal(warn.length, 0);
  const [cs] = await tb.readTable(Buffer.from('Номер;Название\r\n1;"а;""б"""\r\n'), 'x.csv'); assert.deepEqual(cs.rows[1], ['1', 'а;"б"']); assert.ok(tb.writeCsv([['=1+1']]).includes("'=1+1"));
  await assert.rejects(tb.readTable(Buffer.from('не архив'), 'a.xlsx'), /не открывается/);
});
test('имена снимков и папок', () => { assert.equal(kindOf('Обложка.jpg', 3), 'front'); assert.equal(kindOf('spine (2).jpg', 3), 'spine'); assert.equal(kindOf('IMG_0001.jpg', 0), 'front'); assert.equal(kindOf('IMG_0002.jpg', 1), 'extra'); assert.equal(skuOf('15217 Абай'), '15217'); assert.equal(skuOf('без номера'), null); });
test('подсказки с титула не выдумываются', () => { assert.deepEqual(guess({ text: '???', lines: [] }), {}); const L = (t, h, y) => ({ t, h, y, conf: 90 }); const g = guess({ text: 'Ч. АЙТМАТОВ\nБЕЛЫЙ ПАРОХОД\nИздательство «Жазушы»\nАлма-Ата 1981', lines: [L('Ч. АЙТМАТОВ', 20, 10), L('БЕЛЫЙ ПАРОХОД', 60, 100), L('Издательство «Жазушы»', 18, 300), L('Алма-Ата 1981', 18, 330)] }); assert.deepEqual(g, { year: 1981, publisher: 'Жазушы', author: 'Ч. Айтматов', title: 'Белый пароход', city: 'Алма-Ата' }); });

test('карточка на обороте титула разбирается по частям, лишнего не добавляется', () => {
  const a = record('Художник Ольга Сахарова Ерашов В. П. Тогда и после: Повести.— М.: Советский писатель. 1988.—512 с. ISBN 5—265—00002—X');
  assert.deepEqual(a, { city: 'Москва', publisher: 'Советский писатель', year: 1988, pages: 512, author: 'Ерашов В. П.', title: 'Тогда и после: Повести' });
  assert.deepEqual(isbns('ISBN 5—265—00002—X'), ['9785265000026']); assert.deepEqual(isbns('ISBN 5—265—00003—X'), [], 'с неверной контрольной цифрой номер не берём');
  const b = record('Толстой Л. Н. Воскресение: Роман / Пер. с англ. Иванова А. Б. — Л.: Худож. лит., 1977. — 432 с., ил.'); assert.equal(b.author, 'Толстой Л. Н.', 'переводчик не автор'); assert.equal(b.publisher, 'Художественная литература');
  assert.equal(record('Акуев М. Рядом с Первым. Документальная повесть. Алматы: “Санат”, 2004. — 128 стр.').pages, 128);
  const none = describe([{ kind: 'title', lines: [{ t: 'жжж', x: 0, y: 0, w: 10, h: 10, conf: 50 }] }]); for (const k of ['year', 'isbn', 'publisher', 'city', 'pages']) assert.equal(none[k], undefined);
});
