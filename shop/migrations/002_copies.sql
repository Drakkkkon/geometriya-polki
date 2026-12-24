-- 2.1: учёт каждого физического экземпляра, согласование с другими площадками, роли, возвраты, история.
-- Сведения о книге, которых раньше некуда было записать. Пустое значение значит «не указано», а не «нет».
ALTER TABLE books ADD COLUMN city TEXT;
ALTER TABLE books ADD COLUMN marks TEXT NOT NULL DEFAULT '';
ALTER TABLE books ADD COLUMN completeness TEXT NOT NULL DEFAULT '';
ALTER TABLE books ADD COLUMN set_kind TEXT;
ALTER TABLE books ADD COLUMN volumes_total INTEGER;
ALTER TABLE books ADD COLUMN vol_label TEXT;
ALTER TABLE books ADD COLUMN no_isbn INTEGER NOT NULL DEFAULT 0;
ALTER TABLE books ADD COLUMN weight INTEGER;
ALTER TABLE books ADD COLUMN ready INTEGER NOT NULL DEFAULT 0;

-- Экземпляр: одна настоящая книга на настоящей полке. uid печатается на этикетке и не меняется никогда.
CREATE TABLE copies(
  id INTEGER PRIMARY KEY, uid TEXT NOT NULL UNIQUE, book_id INTEGER NOT NULL REFERENCES books(id) ON DELETE CASCADE,
  state TEXT NOT NULL DEFAULT 'available' CHECK(state IN ('available','reserved','awaiting_payment','paid','sold','returned','withdrawn')),
  order_id INTEGER REFERENCES orders(id) ON DELETE SET NULL, channel TEXT NOT NULL DEFAULT '', price INTEGER, place TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
CREATE INDEX cp_book ON copies(book_id, state);
CREATE INDEX cp_order ON copies(order_id) WHERE order_id IS NOT NULL;
CREATE INDEX cp_state ON copies(state, updated_at) WHERE state<>'available';
CREATE TABLE copy_events(id INTEGER PRIMARY KEY, copy_id INTEGER NOT NULL REFERENCES copies(id) ON DELETE CASCADE, at INTEGER NOT NULL,
  was TEXT, state TEXT NOT NULL, who TEXT NOT NULL DEFAULT '', why TEXT NOT NULL DEFAULT '', order_id INTEGER);
CREATE INDEX ce_copy ON copy_events(copy_id);
CREATE TABLE order_copies(order_id INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE, copy_id INTEGER NOT NULL REFERENCES copies(id) ON DELETE CASCADE, PRIMARY KEY(order_id, copy_id)) WITHOUT ROWID;

-- Переносим остатки 2.0: сколько штук на складе, столько экземпляров; плюс те, что лежат в действующих заказах.
WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM n WHERE i<9999)
INSERT INTO copies(uid,book_id,state,created_at,updated_at) SELECT 'GP'||b.id||'-'||n.i, b.id, 'available', b.created_at, b.updated_at FROM books b JOIN n ON n.i<=b.stock;
WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM n WHERE i<9999)
INSERT INTO copies(uid,book_id,state,order_id,channel,price,created_at,updated_at)
  SELECT 'GP'||i.book_id||'-'||o.id||'z'||n.i, i.book_id, CASE WHEN o.status='done' THEN 'sold' WHEN o.pay_status='paid' THEN 'paid' WHEN o.pay_status='pending' THEN 'awaiting_payment' ELSE 'reserved' END, o.id, 'shop', i.price, o.created_at, o.updated_at
  FROM order_items i JOIN orders o ON o.id=i.order_id JOIN n ON n.i<=i.qty WHERE o.stock_held=1 AND i.book_id IS NOT NULL;
INSERT INTO order_copies SELECT order_id, id FROM copies WHERE order_id IS NOT NULL;

-- books.stock теперь считает база: число экземпляров «в наличии». Записать туда другое число невозможно ни из какого места программы.
CREATE TRIGGER cp_ai AFTER INSERT ON copies BEGIN UPDATE books SET stock=(SELECT count(*) FROM copies WHERE book_id=NEW.book_id AND state='available'), sold=(SELECT count(*) FROM copies WHERE book_id=NEW.book_id AND state='sold') WHERE id=NEW.book_id; END;
CREATE TRIGGER cp_au AFTER UPDATE OF state, book_id ON copies BEGIN UPDATE books SET stock=(SELECT count(*) FROM copies WHERE book_id=books.id AND state='available'), sold=(SELECT count(*) FROM copies WHERE book_id=books.id AND state='sold') WHERE id IN (OLD.book_id, NEW.book_id); END;
CREATE TRIGGER cp_ad AFTER DELETE ON copies BEGIN UPDATE books SET stock=(SELECT count(*) FROM copies WHERE book_id=OLD.book_id AND state='available') WHERE id=OLD.book_id; END;
CREATE TRIGGER books_stock_u BEFORE UPDATE OF stock ON books WHEN NEW.stock<>(SELECT count(*) FROM copies WHERE book_id=NEW.id AND state='available') BEGIN SELECT RAISE(ABORT, 'stock меняется только через экземпляры'); END;
CREATE TRIGGER books_stock_i AFTER INSERT ON books WHEN NEW.stock<>0 BEGIN SELECT RAISE(ABORT, 'stock меняется только через экземпляры'); END;

-- Другие площадки, где продаются те же самые экземпляры.
CREATE TABLE channels(code TEXT PRIMARY KEY, title TEXT NOT NULL, enabled INTEGER NOT NULL DEFAULT 1, mode TEXT NOT NULL DEFAULT 'manual' CHECK(mode IN ('manual','page')),
  max_age_min INTEGER NOT NULL DEFAULT 60, last_at INTEGER, last_note TEXT NOT NULL DEFAULT '');
INSERT INTO channels(code,title) VALUES('oldbook','oldbook.kz');
CREATE TABLE listings(channel TEXT NOT NULL REFERENCES channels(code) ON DELETE CASCADE, book_id INTEGER NOT NULL REFERENCES books(id) ON DELETE CASCADE,
  url TEXT, stock INTEGER, seen_at INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(channel, book_id)) WITHOUT ROWID;
CREATE INDEX ls_book ON listings(book_id);
INSERT INTO listings(channel,book_id,url) SELECT 'oldbook', id, source_url FROM books WHERE source_url LIKE 'https://oldbook.kz/%';
CREATE TABLE stock_tasks(id INTEGER PRIMARY KEY, at INTEGER NOT NULL, channel TEXT NOT NULL, book_id INTEGER NOT NULL REFERENCES books(id) ON DELETE CASCADE,
  copy_id INTEGER REFERENCES copies(id) ON DELETE CASCADE, order_id INTEGER, kind TEXT NOT NULL CHECK(kind IN ('remove','ask','put_back','more')), done_at INTEGER, done_by TEXT, result TEXT);
CREATE INDEX st_open ON stock_tasks(book_id, channel) WHERE done_at IS NULL;

ALTER TABLE orders ADD COLUMN needs_check INTEGER NOT NULL DEFAULT 0;
ALTER TABLE orders ADD COLUMN lang TEXT NOT NULL DEFAULT 'ru';
ALTER TABLE payments ADD COLUMN refunded INTEGER NOT NULL DEFAULT 0;
ALTER TABLE payments ADD COLUMN refund_try INTEGER;
ALTER TABLE payments ADD COLUMN problem TEXT;
CREATE TABLE returns(id INTEGER PRIMARY KEY, order_id INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE, copy_id INTEGER NOT NULL REFERENCES copies(id) ON DELETE CASCADE,
  reason TEXT NOT NULL DEFAULT '', amount INTEGER NOT NULL CHECK(amount>=0), state TEXT NOT NULL DEFAULT 'asked' CHECK(state IN ('asked','received','closed','refused')),
  money INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
CREATE INDEX rt_order ON returns(order_id);

ALTER TABLE admins ADD COLUMN role TEXT NOT NULL DEFAULT 'owner';
ALTER TABLE admins ADD COLUMN active INTEGER NOT NULL DEFAULT 1;
CREATE TABLE book_history(id INTEGER PRIMARY KEY, book_id INTEGER NOT NULL REFERENCES books(id) ON DELETE CASCADE, at INTEGER NOT NULL, who TEXT NOT NULL, changes TEXT NOT NULL);
CREATE INDEX bh_book ON book_history(book_id, id);

ALTER TABLE import_items ADD COLUMN problems TEXT;
ALTER TABLE import_items ADD COLUMN expected INTEGER;
-- Что уже забрано из папки «Фотопочты»: повторный просмотр не читает файлы заново.
CREATE TABLE import_files(folder TEXT NOT NULL, name TEXT NOT NULL, size INTEGER NOT NULL, mtime INTEGER NOT NULL, sha TEXT, photo_id INTEGER, error TEXT, at INTEGER NOT NULL, PRIMARY KEY(folder, name)) WITHOUT ROWID;

-- Поиск: добавлен столбец alt с латиницей и упрощёнными казахскими буквами. Заполняется программой при запуске.
DROP TABLE books_fts;
CREATE VIRTUAL TABLE books_fts USING fts5(title, author, publisher, codes, descr, alt, tokenize="unicode61 remove_diacritics 0", prefix='2 3');
CREATE INDEX b_work ON books(author_text, title);

ALTER TABLE cabinets ADD COLUMN hall TEXT NOT NULL DEFAULT '';
