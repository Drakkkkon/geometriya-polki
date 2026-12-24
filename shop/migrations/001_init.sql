CREATE TABLE categories(
  id INTEGER PRIMARY KEY, slug TEXT NOT NULL UNIQUE, name TEXT NOT NULL, name_kk TEXT, name_en TEXT,
  parent_id INTEGER REFERENCES categories(id) ON DELETE SET NULL, pos INTEGER NOT NULL DEFAULT 0, descr TEXT NOT NULL DEFAULT ''
);
CREATE TABLE publishers(id INTEGER PRIMARY KEY, slug TEXT NOT NULL UNIQUE, name TEXT NOT NULL UNIQUE);
CREATE TABLE authors(id INTEGER PRIMARY KEY, slug TEXT NOT NULL UNIQUE, name TEXT NOT NULL UNIQUE);
CREATE TABLE books(
  id INTEGER PRIMARY KEY, sku TEXT NOT NULL UNIQUE, slug TEXT NOT NULL UNIQUE,
  title TEXT NOT NULL, publisher_id INTEGER REFERENCES publishers(id) ON DELETE SET NULL,
  category_id INTEGER REFERENCES categories(id) ON DELETE SET NULL,
  year INTEGER, pages INTEGER, isbn TEXT, lang TEXT, lang_hint TEXT,
  binding TEXT CHECK(binding IN ('hard','soft') OR binding IS NULL),
  cond TEXT, defects TEXT NOT NULL DEFAULT '', descr TEXT NOT NULL DEFAULT '',
  h REAL, w REAL, t REAL, volumes INTEGER NOT NULL DEFAULT 1 CHECK(volumes>0),
  price INTEGER CHECK(price IS NULL OR price>0),
  stock INTEGER NOT NULL DEFAULT 1 CHECK(stock>=0),
  status TEXT NOT NULL DEFAULT 'draft' CHECK(status IN ('draft','published','archived')),
  rare INTEGER NOT NULL DEFAULT 0, adult INTEGER NOT NULL DEFAULT 0,
  author_text TEXT NOT NULL DEFAULT '', cover TEXT, spine TEXT,
  color TEXT, source_url TEXT, views INTEGER NOT NULL DEFAULT 0, sold INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, published_at INTEGER
);
-- Витрина всегда спрашивает «в продаже и есть в наличии», поэтому индексы частичные: они маленькие и отдают страницу без сортировки.
CREATE INDEX b_new ON books(published_at DESC, id DESC) WHERE status='published' AND stock>0;
CREATE INDEX b_price ON books(price, id) WHERE status='published' AND stock>0;
CREATE INDEX b_year ON books(year, id) WHERE status='published' AND stock>0;
CREATE INDEX b_title ON books(title, id) WHERE status='published' AND stock>0;
CREATE INDEX b_cat ON books(category_id, price) WHERE status='published' AND stock>0;
CREATE INDEX b_publ ON books(publisher_id) WHERE status='published' AND stock>0;
CREATE INDEX b_views ON books(views DESC, id) WHERE status='published' AND stock>0 AND views>=5;
-- Все столбцы фильтров в одном индексе: подсчёт вариантов не трогает саму таблицу.
CREATE INDEX b_facet ON books(category_id, publisher_id, price, year, lang, cond, binding, rare) WHERE status='published' AND stock>0;
CREATE INDEX b_isbn ON books(isbn) WHERE isbn IS NOT NULL;
CREATE TABLE book_authors(
  book_id INTEGER NOT NULL REFERENCES books(id) ON DELETE CASCADE,
  author_id INTEGER NOT NULL REFERENCES authors(id) ON DELETE CASCADE, pos INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY(book_id, author_id)) WITHOUT ROWID;
CREATE INDEX ba_author ON book_authors(author_id);
CREATE TABLE photos(
  id INTEGER PRIMARY KEY, book_id INTEGER NOT NULL REFERENCES books(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK(kind IN ('front','spine','back','title','page','extra')),
  vol INTEGER NOT NULL DEFAULT 1, pos INTEGER NOT NULL DEFAULT 0,
  key TEXT NOT NULL, w INTEGER NOT NULL, h INTEGER NOT NULL, original TEXT NOT NULL, sha TEXT NOT NULL
);
CREATE INDEX ph_book ON photos(book_id, kind, vol, pos);
CREATE INDEX ph_sha ON photos(sha);
CREATE VIRTUAL TABLE books_fts USING fts5(title, author, publisher, codes, descr, tokenize="unicode61 remove_diacritics 0", prefix='2 3');

CREATE TABLE cabinets(id INTEGER PRIMARY KEY, slug TEXT NOT NULL UNIQUE, title TEXT NOT NULL, title_kk TEXT, title_en TEXT,
  note TEXT NOT NULL DEFAULT '', rows INTEGER NOT NULL DEFAULT 3 CHECK(rows BETWEEN 1 AND 7), pos INTEGER NOT NULL DEFAULT 0, visible INTEGER NOT NULL DEFAULT 1);
CREATE TABLE placements(book_id INTEGER PRIMARY KEY REFERENCES books(id) ON DELETE CASCADE,
  cabinet_id INTEGER NOT NULL REFERENCES cabinets(id) ON DELETE CASCADE, row INTEGER NOT NULL, pos INTEGER NOT NULL,
  mode TEXT NOT NULL DEFAULT 'spine' CHECK(mode IN ('spine','face','lie')));
CREATE INDEX pl_cab ON placements(cabinet_id, row, pos);
CREATE TABLE collections(id INTEGER PRIMARY KEY, slug TEXT NOT NULL UNIQUE, title TEXT NOT NULL, descr TEXT NOT NULL DEFAULT '',
  year_max INTEGER, year_min INTEGER, category_id INTEGER REFERENCES categories(id) ON DELETE SET NULL, price_max INTEGER,
  pos INTEGER NOT NULL DEFAULT 0, visible INTEGER NOT NULL DEFAULT 1);
CREATE TABLE collection_books(collection_id INTEGER NOT NULL REFERENCES collections(id) ON DELETE CASCADE,
  book_id INTEGER NOT NULL REFERENCES books(id) ON DELETE CASCADE, pos INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(collection_id, book_id)) WITHOUT ROWID;

CREATE TABLE cart_items(visitor TEXT NOT NULL, book_id INTEGER NOT NULL REFERENCES books(id) ON DELETE CASCADE,
  qty INTEGER NOT NULL CHECK(qty>0), at INTEGER NOT NULL, PRIMARY KEY(visitor, book_id)) WITHOUT ROWID;
CREATE TABLE favorites(visitor TEXT NOT NULL, book_id INTEGER NOT NULL REFERENCES books(id) ON DELETE CASCADE,
  at INTEGER NOT NULL, PRIMARY KEY(visitor, book_id)) WITHOUT ROWID;

CREATE TABLE orders(
  id INTEGER PRIMARY KEY, number TEXT NOT NULL UNIQUE, token TEXT NOT NULL UNIQUE, visitor TEXT, idem TEXT UNIQUE,
  status TEXT NOT NULL CHECK(status IN ('new','confirmed','packed','shipped','ready','done','cancelled')),
  pay_status TEXT NOT NULL DEFAULT 'unpaid' CHECK(pay_status IN ('unpaid','pending','paid','refund_needed','refunded')),
  pay_method TEXT NOT NULL, delivery TEXT NOT NULL, delivery_price INTEGER CHECK(delivery_price IS NULL OR delivery_price>=0),
  goods INTEGER NOT NULL CHECK(goods>0), name TEXT NOT NULL, phone TEXT NOT NULL, email TEXT NOT NULL DEFAULT '',
  city TEXT NOT NULL DEFAULT '', address TEXT NOT NULL DEFAULT '', postcode TEXT NOT NULL DEFAULT '', comment TEXT NOT NULL DEFAULT '',
  note TEXT NOT NULL DEFAULT '', track TEXT NOT NULL DEFAULT '', stock_held INTEGER NOT NULL DEFAULT 1,
  reserve_until INTEGER, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
);
CREATE INDEX o_created ON orders(created_at DESC);
CREATE INDEX o_visitor ON orders(visitor);
CREATE INDEX o_phone ON orders(phone);
CREATE INDEX o_reserve ON orders(reserve_until) WHERE reserve_until IS NOT NULL;
CREATE TABLE order_items(order_id INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE, book_id INTEGER REFERENCES books(id) ON DELETE SET NULL,
  sku TEXT NOT NULL, title TEXT NOT NULL, price INTEGER NOT NULL CHECK(price>0), qty INTEGER NOT NULL CHECK(qty>0));
CREATE INDEX oi_order ON order_items(order_id);
CREATE TABLE order_events(id INTEGER PRIMARY KEY, order_id INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  at INTEGER NOT NULL, text TEXT NOT NULL, public INTEGER NOT NULL DEFAULT 1);
CREATE INDEX oe_order ON order_events(order_id);
CREATE TABLE payments(id INTEGER PRIMARY KEY, order_id INTEGER NOT NULL REFERENCES orders(id), provider TEXT NOT NULL, ext_id TEXT,
  amount INTEGER NOT NULL CHECK(amount>0), status TEXT NOT NULL CHECK(status IN ('created','paid','failed','refunded')), created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
CREATE UNIQUE INDEX pay_ext ON payments(provider, ext_id) WHERE ext_id IS NOT NULL;
CREATE INDEX pay_order ON payments(order_id);

CREATE TABLE delivery_methods(code TEXT PRIMARY KEY, title TEXT NOT NULL, note TEXT NOT NULL DEFAULT '', price INTEGER, free_from INTEGER,
  need_address INTEGER NOT NULL DEFAULT 1, active INTEGER NOT NULL DEFAULT 1, pos INTEGER NOT NULL DEFAULT 0);
CREATE TABLE outbox(id INTEGER PRIMARY KEY, channel TEXT NOT NULL, addr TEXT NOT NULL, subject TEXT NOT NULL DEFAULT '', body TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'queued', tries INTEGER NOT NULL DEFAULT 0, error TEXT NOT NULL DEFAULT '', created_at INTEGER NOT NULL, sent_at INTEGER);
CREATE INDEX ob_status ON outbox(status);
CREATE TABLE settings(key TEXT PRIMARY KEY, value TEXT NOT NULL) WITHOUT ROWID;
CREATE TABLE stats(day TEXT NOT NULL, key TEXT NOT NULL, n INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(day, key)) WITHOUT ROWID;

CREATE TABLE admins(id INTEGER PRIMARY KEY, login TEXT NOT NULL UNIQUE, pass TEXT NOT NULL, created_at INTEGER NOT NULL);
CREATE TABLE sessions(hash TEXT PRIMARY KEY, admin_id INTEGER NOT NULL REFERENCES admins(id) ON DELETE CASCADE, created_at INTEGER NOT NULL, seen_at INTEGER NOT NULL) WITHOUT ROWID;
CREATE TABLE audit(id INTEGER PRIMARY KEY, admin TEXT NOT NULL, at INTEGER NOT NULL, action TEXT NOT NULL, details TEXT NOT NULL DEFAULT '');

CREATE TABLE import_items(id INTEGER PRIMARY KEY, folder TEXT NOT NULL UNIQUE, sku TEXT, book_id INTEGER REFERENCES books(id) ON DELETE SET NULL,
  status TEXT NOT NULL DEFAULT 'receiving' CHECK(status IN ('receiving','draft','published','skipped')), ocr TEXT, meta TEXT, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
