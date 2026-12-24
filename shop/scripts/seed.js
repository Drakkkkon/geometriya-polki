// Переносит настоящий каталог из books3d/books100.js: названия, цены, состояние, размеры и фотографии. Ничего не дописывает от себя.
import fs from 'node:fs';
import path from 'node:path';
import { ROOT } from '../src/config.js';
import { run, tx, now, setSetting, get } from '../src/db.js';
import { saveBook } from '../src/catalog.js';
import { addPhoto } from '../src/photos.js';
import { arrange } from '../src/shelves.js';
import { slugify } from '../src/util.js';

const REPO = path.resolve(ROOT, '..');
const CATS = [['kazakhstan', 'Казахстан', 'Қазақстан', 'Kazakhstan'], ['proza', 'Проза и классика', 'Проза және классика', 'Fiction and classics'], ['fantastika-i-detektivy', 'Фантастика и детективы', 'Фантастика және детектив', 'Science fiction and crime'], ['poeziya', 'Поэзия', 'Поэзия', 'Poetry'], ['istoriya-i-znaniya', 'История, искусство, знания', 'Тарих, өнер, білім', 'History, art, non-fiction'], ['detyam', 'Детям и подросткам', 'Балалар мен жасөспірімдерге', 'Children and teens']];
const KZ = { 'Казахстанская - Художественная лит': 'Художественная литература Казахстана', 'Казахстанская - Учебная, справочная литература': 'Справочники о Казахстане', 'Казахстанская - Искусство': 'Искусство Казахстана', 'Казахстанская - История, краеведение, этнография, мифология': 'Краеведение и этнография', 'Казахстанская - Поэзия': 'Поэзия Казахстана', 'Казахстанская - Биографии, мемуары': 'Биографии и мемуары Казахстана' };
const top = g => /^Казахстанская|Казахстана|Национальная/.test(g) ? 0 : /^(Детск|Подростк|Комикс|Манга)/.test(g) ? 5 : /^Поэзия/.test(g) ? 3 : /антастика|Фэнтези|Хоррор|Детектив/.test(g) ? 2 : /^(Антроп|Афор|Биогр|История|Литература по само|Публиц|Шахм)/.test(g) ? 4 : 1;

export const SETTINGS = {
  shop_name: 'Геометрия Полки', hero_title: 'Букинистический магазин, в котором можно подойти к полке',
  seo_title: 'Геометрия Полки: букинистические книги в Алматы', seo_descr: 'Букинистические книги с фотографиями каждого экземпляра: обложка, корешок, страницы. Самовывоз в Алматы и доставка по Казахстану.',
  about_short: 'Букинистические книги в Алматы. У каждой свои фотографии и настоящие размеры.',
  about: 'Мы продаём книги, которые уже кто-то прочитал. Каждую фотографируем отдельно: обложку, корешок, страницы внутри. На снимках именно тот экземпляр, который вы получите.\n\nКниги на полках стоят в настоящую величину: высота, ширина и толщина взяты с самих книг.',
  // Контакты взяты с oldbook.kz. Владельцу нужно их подтвердить.
  phone: '+7 700 830-54-68', email: 'oldbookkz@gmail.com', street: 'ул. Уалиханова, 83', city: 'Алматы', address: 'Алматы, ул. Уалиханова, 83',
  hours: 'Понедельник–пятница: 11:00–18:00, перерыв 13:00–15:00\nСуббота и воскресенье: 15:00–17:00', legal: 'ИП OldBook', locales: 'ru',
  privacy: 'Чтобы выполнить заказ, мы просим имя, телефон, адрес доставки и, по желанию, почту. Больше ничего не собираем.\n\nКто видит эти данные: сотрудники магазина и служба доставки, которой мы передаём посылку. Данные банковских карт вводятся на странице банка, к нам они не попадают.\n\nГде хранятся: в базе магазина. Корзина и избранное привязаны к случайному номеру в вашем браузере, без имени.\n\nКак удалить: напишите на почту магазина с номером заказа, и мы удалим личные данные из заказа.',
  returns: ''
};
export async function seed(log = () => {}) {
  const src = fs.readFileSync(path.join(REPO, 'books3d', 'books100.js'), 'utf8'), a = src.indexOf('window.OLDBOOKS=') + 16; const list = JSON.parse(src.slice(a, src.indexOf('];', a) + 1));
  tx(() => {
    for (const [k, v] of Object.entries(SETTINGS)) if (!get('SELECT 1 FROM settings WHERE key=?', k)) setSetting(k, v); setSetting('stock_source', 'Каталог и наличие перенесены из «Геометрии Полки» 1.17: снимок oldbook.kz от 14 ноября 2026 года.');
    CATS.forEach((c, i) => run('INSERT OR IGNORE INTO categories(slug,name,name_kk,name_en,pos) VALUES(?,?,?,?,?)', ...c, i));
    [['pickup', 'Самовывоз, Алматы', 'ул. Уалиханова, 83', 0, 0, 0], ['courier', 'Курьер по Алматы', '', null, 1, 1], ['kazpost', 'Казпочта по Казахстану', 'Цена зависит от веса и адреса', null, 1, 2]].forEach(m => run('INSERT OR IGNORE INTO delivery_methods(code,title,note,price,need_address,pos) VALUES(?,?,?,?,?,?)', ...m));
    // Способы, которые названы на oldbook.kz. Выключены и без цен: условия вписывает владелец.
    [['cdek', 'СДЭК'], ['yandex', 'Яндекс или inDriver по Алматы'], ['ozonwb', 'Через Ozon или Wildberries'], ['flip', 'Через Flip']].forEach(([c, t], i) => run('INSERT OR IGNORE INTO delivery_methods(code,title,note,price,need_address,pos,active) VALUES(?,?,?,NULL,1,?,0)', c, t, '', 10 + i));
  });
  const catId = s => get('SELECT id FROM categories WHERE slug=?', s).id, by = new Map(); for (const b of list) by.has(b.sku) ? by.get(b.sku).push(b) : by.set(b.sku, [b]);
  let n = 0; const groups = [...by.entries()].sort((x, y) => +x[0] - +y[0]), base = now() - groups.length * 60e3, cab = CATS.map(() => []);
  for (const [sku, vols] of groups) {
    const b = vols[0], ti = top(b.genre), sub = KZ[b.genre] || b.genre.trim(), title = b.title.replace(/ · Том \d+$/, ''); let cid = catId(CATS[ti][0]);
    if (sub !== CATS[ti][1]) { let s = slugify(sub); if (get('SELECT 1 FROM categories WHERE slug=? AND parent_id IS NULL', s)) s += '-2'; run('INSERT OR IGNORE INTO categories(slug,name,parent_id,pos) VALUES(?,?,?,?)', s, sub, cid, 100); cid = catId(s); }
    const have = get('SELECT id FROM books WHERE sku=?', sku); // прерванный перенос продолжается с того же места
    const id = saveBook(have?.id ?? null, { sku, title, authors: b.author.split(/,\s*/).filter(Boolean), publisher: b.publisher, category_id: cid, year: +b.year || null, pages: b.pages || null, binding: b.binding === 'Твердый' ? 'hard' : b.binding === 'Мягкий' ? 'soft' : null, cond: b.cond === 'Удовл' ? 'Удовлетворительное' : b.cond, descr: b.desc, h: b.h, w: b.w, t: b.t, volumes: vols.length, price: b.price || null, stock: 1, status: 'published', adult: /Эротическ/.test(b.genre) ? 1 : 0, color: b.c, source_url: b.url, lang_hint: /[әғқңөұүһі]/i.test(title) ? 'kk' : /^[\x20-\x7e]+$/.test(title) ? 'en' : null });
    run('UPDATE books SET published_at=?, created_at=? WHERE id=?', base + n * 60e3, base + n * 60e3, id);
    const put = async (f, o) => { const p = path.join(REPO, f); if (fs.existsSync(p)) await addPhoto(id, fs.readFileSync(p), o); };
    for (const v of vols) { await put(v.front, { kind: 'front', vol: v.vol || 1 }); await put(v.spine, { kind: 'spine', vol: v.vol || 1 }); if (v.back) await put(v.back, { kind: 'back', vol: v.vol || 1 }); }
    for (let i = 1; i <= 5; i++) await put(`books3d/pages/${sku}-${i}.webp`, { kind: 'page', pos: i });
    cab[ti].push(id); if (++n % 20 === 0) log(`Книги: ${n} из ${groups.length}`);
  }
  const col = (slug, title, descr, o) => run('INSERT OR IGNORE INTO collections(slug,title,descr,year_max,category_id,price_max,pos) VALUES(?,?,?,?,?,?,?)', slug, title, descr, o.y ?? null, o.c ?? null, o.p ?? null, o.n);
  col('do-1970-goda', 'Изданы до 1970 года', 'Старые издания из каталога, от самых ранних.', { y: 1969, n: 0 }); col('kazakhstan', 'О Казахстане и на казахском', 'История, проза и стихи Казахстана.', { c: catId('kazakhstan'), n: 1 }); col('do-1500-tenge', 'Книги до 1500 ₸', '', { p: 1500, n: 2 }); col('detyam', 'Детям и подросткам', '', { c: catId('detyam'), n: 3 });
  const CAB = [['kazakhstan', 'Казахстан', [0], 2], ['proza', 'Проза и классика', [1], 3], ['fantastika', 'Фантастика и детективы', [2], 2], ['poeziya-istoriya', 'Поэзия, история, искусство', [3, 4], 2], ['detyam', 'Детям и подросткам', [5], 2]];
  CAB.forEach(([slug, title, t, rows], i) => { run('INSERT OR IGNORE INTO cabinets(slug,title,rows,pos,hall) VALUES(?,?,?,?,?)', slug, title, rows, i, ['Казахстан', 'Литература', 'Литература', 'Литература', 'Детская'][i]); arrange(get('SELECT id FROM cabinets WHERE slug=?', slug).id, t.flatMap(k => cab[k])); });
  setSetting('seeded', '1'); log(`Перенесено книг: ${n}`); return n;
}
if (import.meta.url === 'file://' + process.argv[1]) { const { migrate } = await import('../src/db.js'); migrate(); await seed(console.log); process.exit(0); }
