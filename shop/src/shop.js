import { cfg } from './config.js';
import { all, get, run, tx, now, setting, bump } from './db.js';
import { route, limit, asset } from './http.js';
import { html, raw, jsonSafe, money, plural, int, clip, phoneKz, dateRu, token, UserError, norm } from './util.js';
import * as cat from './catalog.js';
import * as ord from './orders.js';
import * as pay from './payments/index.js';
import { room, roomData, SHELF } from './shelves.js';
import { url, srcset } from './photos.js';
import { page, L, t, cards, cover, crumbs, crumbsLd, csrf, icon } from './layout.js';

const wrap = (b, cls = '') => html`<div class="wrap ${cls}">${b}</div>`;
const nBooks = n => `${n.toLocaleString('ru-RU')} ${plural(n, 'книга', 'книги', 'книг')}`;

// ---------- шкафы ----------
function roomHtml(c, cabs, { eager = 1 } = {}) {
  const tall = Math.max(...cabs.map(k => k.rows.length)); // ниже открытых полок у невысоких шкафов дверцы
  return html`<div class="room" id="room" tabindex="0" role="region" aria-label="Книжные шкафы, прокручиваются вбок"><div class="room-track">
${cabs.map((k, ki) => html`<section class="cab" id="cab-${k.slug}" aria-label="${k.title}"><div class="cab-cornice"></div><div class="cab-frieze"><h2 class="plate">${k.title}</h2></div>
<div class="cab-body">${k.rows.map(r => html`<div class="row"><div class="row-in">${r.items.map(i => {
    const b = i.book, st = `--x:${i.x};--y:${i.y};--w:${i.w};--h:${i.h};--c:${b.color || '#6b5a48'}`, lazy = ki < eager ? '' : raw('loading="lazy"');
    const img = i.kind === 'face' ? (b.cover ? html`<img src="${url(b.cover, 200)}" srcset="${srcset(b.cover, 520)}" sizes="100px" alt="" ${lazy} decoding="async">` : '') : i.spine ? html`<img src="${url(i.spine, 360)}" alt="" ${lazy} decoding="async">` : html`<span class="spine-t">${b.title}</span>`;
    return html`<a class="bk ${i.kind}" href="${L(c, '/book/' + b.slug)}" data-b="${b.id}" data-v="${i.v}" style="${st}" aria-label="${b.title}${b.author ? ', ' + b.author : ''}${b.price ? ', ' + money(b.price) : ''}">${img}</a>`; })}</div></div>`)}${k.rows.length < tall ? html`<div class="cab-doors" style="--n:${tall - k.rows.length}"><i></i><i></i></div>` : ''}</div><div class="cab-base"></div></section>`)}
</div></div>`;
}
const roomTools = html`<div class="room-tools" hidden><button type="button" data-room="prev" aria-label="Шкаф левее">‹</button><button type="button" data-room="next" aria-label="Шкаф правее">›</button><button type="button" data-room="in" aria-label="Подойти ближе">+</button><button type="button" data-room="out" aria-label="Отойти">−</button></div>`;
const roomJson = () => html`<script type="application/json" id="room-data">${cat.memo('roomjson', () => jsonSafe(roomData()))}</script>`;

route('GET', '/', c => {
  const cabs = cat.memo('room', room), n = cat.count({}), fresh = cat.memo('fresh', () => cat.find({}, { limit: 12 })), cols = cat.memo('cols', () => all('SELECT * FROM collections WHERE visible=1 ORDER BY pos,id').map(k => ({ k, b: cat.collectionBooks(k, 7) })).filter(x => x.b.length > 2));
  const rare = cat.memo('rare', () => cat.find({ rare: 1 }, { limit: 12 })), pop = cat.memo('pop', () => all(`SELECT ${cat.CARD} FROM books b WHERE b.status='published' AND b.stock>0 AND b.views>=5 ORDER BY b.views DESC, b.id LIMIT 12`));
  const favs = c.cookies.gp_v ? all('SELECT b.* FROM favorites f JOIN books b ON b.id=f.book_id WHERE f.visitor=? ORDER BY f.at DESC LIMIT 3', c.visitor) : [], rec = [...new Map(favs.flatMap(b => cat.related(b, 5)).map(b => [b.id, b])).values()].slice(0, 12);
  const phone = setting('phone'); bump('visit_home');
  page(c, { title: setting('seo_title', 'Геометрия Полки: букинистические книги в Алматы'), descr: setting('seo_descr'), canonical: '/', cls: 'has-room', room: true, scripts: ['js/room.js'], image: fresh[0]?.cover && url(fresh[0].cover, 800, 'jpg'),
    ld: [{ '@type': 'BookStore', '@id': cfg.base + '/#shop', name: setting('shop_name'), url: cfg.base + '/', telephone: phone, email: setting('email'), address: { '@type': 'PostalAddress', streetAddress: setting('street'), addressLocality: setting('city'), addressCountry: 'KZ' }, currenciesAccepted: 'KZT' },
      { '@type': 'WebSite', url: cfg.base + '/', name: setting('shop_name'), potentialAction: { '@type': 'SearchAction', target: cfg.base + '/catalog?q={search_term_string}', 'query-input': 'required name=search_term_string' } }],
    body: html`<section class="hall"><div class="hall-head"><h1>${setting('hero_title')}</h1><p>${nBooks(n)} в ${cabs.length} ${plural(cabs.length, 'шкафу', 'шкафах', 'шкафах')}. Нажмите на корешок, и книга повернётся к вам обложкой.</p></div>
${roomHtml(c, cabs)}${roomTools}</section>${roomJson()}
${wrap(html`<section class="sec"><div class="sec-h"><h2>${t(c.lang, 'newest')}</h2><a href="${L(c, '/catalog')}">Весь каталог</a></div>${cards(c, fresh)}</section>
${rare.length ? html`<section class="sec"><div class="sec-h"><h2>Редкие и коллекционные</h2><a href="${L(c, '/catalog?rare=1')}">Все редкие</a></div>${cards(c, rare)}</section>` : ''}
${rec.length ? html`<section class="sec"><div class="sec-h"><h2>К вашему избранному</h2></div>${cards(c, rec)}</section>` : ''}
${pop.length >= 6 ? html`<section class="sec"><div class="sec-h"><h2>Чаще всего смотрят</h2></div>${cards(c, pop)}</section>` : ''}
${cols.length ? html`<section class="sec"><div class="sec-h"><h2>${t(c.lang, 'collections')}</h2></div><div class="cols">${cols.map(({ k, b }) => colRow(c, k, b))}</div></section>` : ''}
<section class="sec cats"><h2>Разделы каталога</h2><ul>${catCounts().map(k => html`<li><a href="${L(c, '/category/' + k.slug)}">${k.name}</a> <span>${k.n}</span></li>`)}</ul></section>
<section class="sec visit"><div><h2>Как нас найти</h2><p>${setting('address')}</p><p class="pre">${setting('hours')}</p><p><a href="tel:${phone.replace(/[^+\d]/g, '')}">${phone}</a></p></div>
<div><h2>${t(c.lang, 'delivery')}</h2><ul class="plain">${ord.deliveries().map(m => html`<li>${m.title}: ${priceText(m)}</li>`)}</ul><p><a href="${L(c, '/delivery')}">Подробные условия</a></p></div></section>`)}` });
});
const priceText = m => m.price == null ? 'стоимость назовём до оплаты' : m.price === 0 ? 'бесплатно' : money(m.price) + (m.free_from != null ? `, от ${money(m.free_from)} бесплатно` : '');
const colRow = (c, k, b) => html`<article class="col"><div><h3><a href="${L(c, '/collection/' + k.slug)}">${k.title}</a></h3>${k.descr ? html`<p>${k.descr}</p>` : ''}</div><div class="col-b" aria-hidden="true">${b.map(x => x.cover ? html`<span style="--h:${x.h || 210};--w:${x.w || 140}">${cover(x.cover, { sizes: '90px', color: x.color })}</span>` : '')}</div></article>`;
const catCounts = () => cat.memo('cats', () => all(`SELECT c.id,c.slug,c.name,(SELECT count(*) FROM books b WHERE b.status='published' AND b.stock>0 AND b.category_id IN (SELECT id FROM categories x WHERE x.id=c.id OR x.parent_id=c.id)) n FROM categories c WHERE c.parent_id IS NULL ORDER BY c.pos,c.name`).filter(x => x.n));

route('GET', '/shelves', c => {
  const cabs = cat.memo('room', room);
  page(c, { title: 'Книжные шкафы: ' + setting('shop_name'), descr: 'Пройдите вдоль шкафов, достаньте книгу с полки и рассмотрите её со всех сторон.', canonical: '/shelves', cls: 'has-room full-room', room: true, scripts: ['js/room.js'], ld: [crumbsLd([['Шкафы']])],
    body: html`<section class="hall hall-full" data-three="${asset('js/three.min.js')}" data-room3d="${asset('js/room3d.js')}" data-wood="${asset('img/wood.jpg')}"><h1 class="sr">Книжные шкафы</h1>
<nav class="cab-tabs" aria-label="Шкафы">${cabs.map(k => html`<a href="#cab-${k.slug}">${k.title}</a>`)}</nav>${roomHtml(c, cabs, { eager: 2 })}${roomTools}
<div class="room-mode" role="group" aria-label="Вид магазина"><button type="button" data-mode="3d" hidden>Зал в 3D</button><button type="button" data-mode="flat" aria-pressed="true">Шкафы</button><a href="${L(c, '/catalog')}">Каталог</a></div></section>${roomJson()}` });
});

// ---------- каталог ----------
function readFilter(c, base = {}) {
  const q = c.q, num = (k, a, b) => int(q.get(k), a, b), f = { ...base };
  if (q.get('q')) f.q = clip(q.get('q'), 120); if (!base.cat) { const k = q.get('cat') && get('SELECT id FROM categories WHERE slug=?', q.get('cat')); if (k) f.cat = k.id; }
  if (!base.pub) { const k = q.get('pub') && get('SELECT id FROM publishers WHERE slug=?', q.get('pub')); if (k) f.pub = k.id; }
  if (cat.LANGS[q.get('lang')]) f.lang = q.get('lang'); if (cat.CONDS.includes(q.get('cond'))) f.cond = q.get('cond'); if (cat.BINDING[q.get('binding')]) f.binding = q.get('binding');
  for (const [k, a, b] of [['pmin', 0, 1e8], ['pmax', 0, 1e8], ['ymin', 1400, 2100], ['ymax', 1400, 2100]]) { const v = num(k, a, b); if (v != null) f[k] = v; }
  if (q.get('sold') === '1') f.sold = 1; if (q.get('rare') === '1') f.rare = 1; return f;
}
const SORT_NAMES = { new: 'новые поступления', cheap: 'дешёвые', dear: 'дорогие', title: 'по алфавиту', old: 'старые издания', young: 'свежие издания' };
function listing(c, { base = {}, title, h1, descr, path, trail, intro = '' }) {
  const sku = clip(c.q.get('q'), 40), hit = sku && get("SELECT slug FROM books WHERE sku=? AND status='published'", sku); if (hit && !base.cat) return c.redirect(L(c, '/book/' + hit.slug)); // точный номер книги
  const f = readFilter(c, base), sort = SORT_NAMES[c.q.get('sort')] ? c.q.get('sort') : 'new', view = c.q.get('view') === 'list' ? 'list' : 'grid', per = 48, n = cat.count(f, sort), last = Math.max(1, Math.ceil(n / per)), pg = Math.min(int(c.q.get('page'), 1, 1e6) || 1, last);
  const list = cat.find(f, { sort, limit: per, offset: (pg - 1) * per }), fc = cat.facets(f), names = new Map(cat.categories().map(k => [k.id, k]));
  const link = o => { const p = new URLSearchParams(c.q); for (const [k, v] of Object.entries(o)) v == null ? p.delete(k) : p.set(k, v); if (!('page' in o)) p.delete('page'); const s = p.toString(); return L(c, path) + (s ? '?' + s : ''); };
  const sel = (name, label, opts, val) => opts.length ? html`<label class="f"><span>${label}</span><select name="${name}"><option value="">все</option>${opts.map(([v, tx, k]) => html`<option value="${v}" ${v === val ? raw('selected') : ''}>${tx}${k != null ? ` (${k})` : ''}</option>`)}</select></label>` : '';
  const filtered = [...c.q.keys()].filter(k => !['page', 'sort', 'view'].includes(k) && c.q.get(k)), exact = f.q && n === 1 && /^[\dXx -]{4,}$/.test(f.q);
  if (exact) return c.redirect(L(c, '/book/' + list[0].slug));
  if (f.q && pg === 1) bump(n ? 'search' : 'search_empty');
  const pages = [...new Set([1, 2, pg - 1, pg, pg + 1, last - 1, last])].filter(p => p >= 1 && p <= last).sort((a, b) => a - b);
  page(c, { title: (f.q ? `Поиск: ${f.q}` : title) + (pg > 1 ? `, страница ${pg}` : ''), descr, canonical: path + (pg > 1 ? '?page=' + pg : ''), noindex: filtered.length > 0 || sort !== 'new' || view !== 'grid', ld: [crumbsLd(trail), { '@type': 'CollectionPage', name: h1, url: cfg.base + path }],
    body: wrap(html`${crumbs(c, trail)}<div class="cat-h"><h1>${f.q ? html`По запросу «${f.q}»` : h1}</h1><p>${n ? nBooks(n) : ''}</p></div>${intro}
<div class="cat"><details class="filters" ${filtered.length ? raw('open') : ''}><summary>${t(c.lang, 'filters')}${filtered.length ? ` (${filtered.length})` : ''}</summary><form action="${L(c, path)}" class="fform">
${f.q ? html`<input type="hidden" name="q" value="${f.q}">` : ''}<input type="hidden" name="sort" value="${sort}"><input type="hidden" name="view" value="${view}">
${base.cat ? '' : sel('cat', t(c.lang, 'genre'), fc.cat.map(r => [names.get(r.id).slug, names.get(r.id).name, r.n]), c.q.get('cat'))}
${sel('pub', t(c.lang, 'publisher'), fc.pub.map(r => [slugOf('publishers', r.id), r.name, r.n]), c.q.get('pub'))}
<fieldset class="f range"><legend>${t(c.lang, 'price')}, ₸</legend><input inputmode="numeric" name="pmin" aria-label="Цена от" placeholder="${fc.range.p0 ?? 'от'}" value="${f.pmin ?? ''}"><input inputmode="numeric" name="pmax" aria-label="Цена до" placeholder="${fc.range.p1 ?? 'до'}" value="${f.pmax ?? ''}"></fieldset>
<fieldset class="f range"><legend>${t(c.lang, 'year')}</legend><input inputmode="numeric" name="ymin" aria-label="Год от" placeholder="${fc.range.y0 ?? 'от'}" value="${f.ymin ?? ''}"><input inputmode="numeric" name="ymax" aria-label="Год до" placeholder="${fc.range.y1 ?? 'до'}" value="${f.ymax ?? ''}"></fieldset>
${sel('cond', t(c.lang, 'cond'), cat.CONDS.map(k => [k, k.toLowerCase(), fc.cond.find(r => r.id === k)?.n]).filter(r => r[2]), f.cond)}
${sel('binding', t(c.lang, 'binding'), fc.binding.map(r => [r.id, cat.BINDING[r.id], r.n]), f.binding)}
${sel('lang', t(c.lang, 'lang'), fc.lang.map(r => [r.id, cat.LANGS[r.id], r.n]), f.lang)}
<label class="chk"><input type="checkbox" name="sold" value="1" ${f.sold ? raw('checked') : ''}> Показывать проданные</label>
<div class="factions"><button class="btn">${t(c.lang, 'show')}</button>${filtered.length ? html`<a href="${L(c, path)}">${t(c.lang, 'reset')}</a>` : ''}</div></form></details>
<div class="res"><div class="res-h"><form action="${L(c, path)}" class="sortf">${[...c.q].filter(([k]) => !['sort', 'page'].includes(k)).map(([k, v]) => html`<input type="hidden" name="${k}" value="${v}">`)}<label>${t(c.lang, 'sort')} <select name="sort" data-auto>${Object.entries(SORT_NAMES).map(([k, v]) => html`<option value="${k}" ${k === sort ? raw('selected') : ''}>${v}</option>`)}</select></label><noscript><button class="btn sm">Применить</button></noscript></form>
<div class="views" role="group" aria-label="Вид списка"><a href="${link({ view: null })}" ${view === 'grid' ? raw('aria-current="true"') : ''}>Сетка</a><a href="${link({ view: 'list' })}" ${view === 'list' ? raw('aria-current="true"') : ''}>Список</a></div></div>
${!n ? html`<div class="empty"><p>Таких книг сейчас нет.</p><p>Проверьте написание или уберите часть условий. ${f.sold ? '' : html`Можно <a href="${link({ sold: 1 })}">посмотреть и среди проданных</a>.`}</p></div>` : view === 'grid' ? cards(c, list, { eager: true })
        : html`<table class="blist"><thead><tr><th></th><th>Книга</th><th>${t(c.lang, 'year')}</th><th>${t(c.lang, 'cond')}</th><th>${t(c.lang, 'price')}</th></tr></thead><tbody>${list.map(b => html`<tr><td>${b.cover ? cover(b.cover, { sizes: '44px', color: b.color }) : ''}</td><td><a href="${L(c, '/book/' + b.slug)}">${b.title}</a><br><small>${b.author}</small></td><td>${b.year ?? ''}</td><td>${b.cond ?? ''}</td><td class="num">${b.stock < 1 ? t(c.lang, 'sold') : b.price ? money(b.price) : t(c.lang, 'ask_price')}</td></tr>`)}</tbody></table>`}
${last > 1 ? html`<nav class="pager" aria-label="Страницы">${pages.map((p, i) => html`${i && p - pages[i - 1] > 1 ? html`<span>…</span>` : ''}<a href="${link({ page: p === 1 ? null : p })}" ${p === pg ? raw('aria-current="page"') : ''}>${p}</a>`)}</nav>` : ''}</div></div>`) });
}
const slugs = new Map(); function slugOf(tbl, id) { const k = tbl + id; if (!slugs.has(k)) slugs.set(k, get(`SELECT slug FROM ${tbl} WHERE id=?`, id)?.slug); return slugs.get(k); }

route('GET', '/catalog', c => listing(c, { title: 'Каталог книг: ' + setting('shop_name'), h1: 'Каталог', descr: 'Букинистические и новые книги в наличии. Поиск по названию, автору, ISBN, отбор по цене, году и состоянию.', path: '/catalog', trail: [['Каталог']] }));
route('GET', '/category/:slug', c => {
  const k = get('SELECT * FROM categories WHERE slug=?', c.p.slug); if (!k) throw new UserError('Нет такого раздела', 404); const kids = all('SELECT * FROM categories WHERE parent_id=? ORDER BY pos,name', k.id), par = k.parent_id && get('SELECT * FROM categories WHERE id=?', k.parent_id);
  listing(c, { base: { cat: k.id }, title: `${k.name}: купить книги в Алматы и с доставкой`, h1: k.name, descr: k.descr || `${k.name}: книги в наличии с фотографиями каждого экземпляра. Доставка по Казахстану.`, path: '/category/' + k.slug, trail: [['Каталог', '/catalog'], ...(par ? [[par.name, '/category/' + par.slug]] : []), [k.name]], intro: kids.length ? html`<p class="kids">${kids.map(x => html`<a href="${L(c, '/category/' + x.slug)}">${x.name}</a>`)}</p>` : '' });
});
route('GET', '/author/:slug', c => { const a = get('SELECT * FROM authors WHERE slug=?', c.p.slug); if (!a) throw new UserError('Нет такого автора', 404); listing(c, { base: { author: a.id }, title: `${a.name}: книги автора`, h1: a.name, descr: `Книги автора ${a.name} в наличии, с фотографиями и ценами.`, path: '/author/' + a.slug, trail: [['Каталог', '/catalog'], [a.name]] }); });
route('GET', '/publisher/:slug', c => { const a = get('SELECT * FROM publishers WHERE slug=?', c.p.slug); if (!a) throw new UserError('Нет такого издательства', 404); listing(c, { base: { pub: a.id }, title: `Издательство «${a.name}»: книги`, h1: a.name, descr: `Книги издательства «${a.name}» в наличии.`, path: '/publisher/' + a.slug, trail: [['Каталог', '/catalog'], [a.name]] }); });
route('GET', '/collections', c => { const cols = all('SELECT * FROM collections WHERE visible=1 ORDER BY pos,id').map(k => ({ k, b: cat.collectionBooks(k, 8) })).filter(x => x.b.length);
  page(c, { title: 'Подборки книг: ' + setting('shop_name'), descr: 'Тематические подборки книг, которые есть в наличии.', canonical: '/collections', ld: [crumbsLd([['Подборки']])], body: wrap(html`${crumbs(c, [['Подборки']])}<h1>${t(c.lang, 'collections')}</h1><div class="cols">${cols.map(x => colRow(c, x.k, x.b))}</div>`) }); });
route('GET', '/collection/:slug', c => { const k = get('SELECT * FROM collections WHERE slug=? AND visible=1', c.p.slug); if (!k) throw new UserError('Нет такой подборки', 404); const tr = [['Подборки', '/collections'], [k.title]];
  page(c, { title: k.title + ': подборка книг', descr: k.descr || k.title, canonical: '/collection/' + k.slug, ld: [crumbsLd(tr)], body: wrap(html`${crumbs(c, tr)}<h1>${k.title}</h1>${k.descr ? html`<p class="lead">${k.descr}</p>` : ''}${cards(c, cat.collectionBooks(k), { eager: true })}`) }); });

// ---------- карточка ----------
const KIND = { front: 'Обложка', spine: 'Корешок', back: 'Задняя сторона', title: 'Титульный лист', page: 'Страница', extra: 'Фото' };
const COND_LD = { 'Отличное': 'UsedCondition', 'Очень хорошее': 'UsedCondition', 'Хорошее': 'UsedCondition', 'Удовлетворительное': 'UsedCondition' };
route('GET', '/book/:slug', c => {
  const b = cat.bookBySlug(c.p.slug); if (!b || b.status === 'draft') throw new UserError('Нет такой книги', 404);
  const ph = cat.photosOf(b.id), au = cat.authorsOf(b.id), rel = cat.related(b), front = ph.find(p => p.kind === 'front') || ph[0], par = b.cat_parent && get('SELECT * FROM categories WHERE id=?', b.cat_parent);
  const ua = String(c.req.headers['user-agent'] || ''); if (!/bot|crawl|spider|preview|lighthouse/i.test(ua)) run('UPDATE books SET views=views+1 WHERE id=?', b.id);
  const has = c.cookies.gp_v && get('SELECT 1 FROM cart_items WHERE visitor=? AND book_id=?', c.visitor, b.id), fav = c.cookies.gp_v && get('SELECT 1 FROM favorites WHERE visitor=? AND book_id=?', c.visitor, b.id);
  const canBuy = b.status === 'published' && b.stock > 0 && b.price != null, trail = [['Каталог', '/catalog'], ...(par ? [[par.name, '/category/' + par.slug]] : []), ...(b.cat ? [[b.cat, '/category/' + b.cat_slug]] : []), [b.title]];
  const facts = [['sku', b.sku], ['author', au.length ? au.map((a, i) => html`${i ? ', ' : ''}<a href="${L(c, '/author/' + a.slug)}">${a.name}</a>`) : null], ['publisher', b.publisher ? html`<a href="${L(c, '/publisher/' + b.publisher_slug)}">${b.publisher}</a>` : null], ['year', b.year], ['pages', b.pages], ['size', b.h && b.w ? `${fmt(b.h)} × ${fmt(b.w)}${b.t ? ' × ' + fmt(b.t) : ''} мм` : null], ['binding', b.binding && cat.BINDING[b.binding]], ['lang', b.lang && cat.LANGS[b.lang]], ['cond', b.cond]].filter(x => x[1]);
  const alt = p => `${KIND[p.kind]}${b.volumes > 1 && p.vol ? ', том ' + p.vol : ''}: ${b.title}`, descr = `${b.title}${b.author_text ? ', ' + b.author_text : ''}. ${[b.publisher, b.year].filter(Boolean).join(', ')}${b.cond ? '. Состояние: ' + b.cond.toLowerCase() : ''}${b.price ? '. Цена ' + money(b.price) : ''}.`;
  const ld = [{ '@type': ['Product', 'Book'], '@id': cfg.base + '/book/' + b.slug, name: b.title, url: cfg.base + '/book/' + b.slug, sku: b.sku, ...(b.descr ? { description: b.descr.slice(0, 1500) } : {}), ...(au.length ? { author: au.map(a => ({ '@type': 'Person', name: a.name })) } : {}), ...(b.publisher ? { publisher: { '@type': 'Organization', name: b.publisher } } : {}), ...(b.year ? { datePublished: String(b.year) } : {}), ...(b.pages ? { numberOfPages: b.pages } : {}), ...(b.isbn ? { isbn: b.isbn, gtin13: b.isbn } : {}), ...(b.lang && b.lang.length === 2 ? { inLanguage: b.lang } : {}), ...(b.binding ? { bookFormat: 'https://schema.org/' + (b.binding === 'hard' ? 'Hardcover' : 'Paperback') } : {}), image: ph.filter(p => p.kind !== 'spine').slice(0, 4).map(p => cfg.base + url(p.key, 800, 'jpg')),
    ...(b.price != null ? { offers: { '@type': 'Offer', url: cfg.base + '/book/' + b.slug, price: b.price, priceCurrency: 'KZT', availability: 'https://schema.org/' + (b.stock > 0 && b.status === 'published' ? 'InStock' : 'SoldOut'), ...(COND_LD[b.cond] ? { itemCondition: 'https://schema.org/UsedCondition' } : {}), seller: { '@type': 'BookStore', name: setting('shop_name') } } } : {}) }, crumbsLd(trail)];
  const big = Math.min(1, 250 / (b.h || 210));
  page(c, { title: `${b.title}${b.author_text ? ', ' + b.author_text : ''}${b.year ? ', ' + b.year : ''}: купить`, descr, canonical: '/book/' + b.slug, ld, image: front && front.kind !== 'spine' ? url(front.key, 800, 'jpg') : undefined, scripts: ['js/gallery.js'],
    body: wrap(html`${crumbs(c, trail)}<article class="book"><div class="book-ph">
<div class="measure" style="--h:${((b.h || 210) * big).toFixed(0)};--w:${((b.w || 140) * big).toFixed(0)};--t:${b.t || 30}">${front && front.kind !== 'spine' ? html`<a class="zoom" href="${url(front.key, 800, 'jpg')}" data-i="0">${cover(front.key, { w: front.w, h: front.h, sizes: '(max-width:760px) 62vw, 380px', alt: alt(front), eager: true, color: b.color })}</a>` : html`<span class="nocover" style="background:${b.color || '#6c6a62'}">Фотографий пока нет</span>`}
${b.h ? html`<span class="dim v" aria-hidden="true"><i>${fmt(b.h)} мм</i></span><span class="dim g" aria-hidden="true"><i>${fmt(b.w)} мм</i></span>` : ''}</div>
${ph.length > 1 ? html`<ul class="thumbs">${ph.map((p, i) => html`<li><a class="zoom ${p.kind}" href="${p.kind === 'spine' ? url(p.key, 800) : url(p.key, 800, 'jpg')}" data-i="${i}" data-set="${p.kind === 'spine' ? '' : srcset(p.key, p.w)}" data-cap="${KIND[p.kind]}${b.volumes > 1 && p.kind !== 'page' ? ', том ' + p.vol : ''}">${p.kind === 'spine' ? html`<img src="${url(p.key, 360)}" width="${p.w}" height="${p.h}" alt="${alt(p)}" loading="lazy">` : cover(p.key, { w: p.w, h: p.h, sizes: '90px', alt: alt(p) })}</a></li>`)}</ul><p class="note">На снимках именно тот экземпляр, который вы получите.</p>` : ''}</div>
<div class="book-in"><h1>${b.title}</h1>${au.length ? html`<p class="book-au">${au.map((a, i) => html`${i ? ', ' : ''}<a href="${L(c, '/author/' + a.slug)}">${a.name}</a>`)}</p>` : ''}
<div class="buy"><p class="price">${b.price != null ? money(b.price) : t(c.lang, 'ask_price')}</p>${b.volumes > 1 ? html`<p class="note">Цена за комплект, ${b.volumes} ${plural(b.volumes, 'том', 'тома', 'томов')}</p>` : ''}
<p class="stock ${b.stock > 0 && b.status === 'published' ? 'yes' : ''}">${b.stock < 1 || b.status !== 'published' ? 'Эта книга уже продана' : b.stock === 1 ? 'В наличии, один экземпляр' : `В наличии ${b.stock}`}</p>
<div class="buy-b">${canBuy ? html`<form method="post" action="/cart/add" data-ajax="cart">${csrf(c)}<input type="hidden" name="id" value="${b.id}"><button class="btn big">${t(c.lang, has ? 'in_cart' : 'add')}</button></form>` : b.stock > 0 && b.status === 'published' ? html`<a class="btn big" href="mailto:${setting('email')}?subject=${encodeURIComponent('Цена книги ' + b.sku)}">Узнать цену</a>` : ''}
<form method="post" action="/favorites/toggle" data-ajax="fav">${csrf(c)}<input type="hidden" name="id" value="${b.id}"><button class="btn ghost big" aria-pressed="${fav ? 'true' : 'false'}" data-on="${t(c.lang, 'fav_del')}" data-off="${t(c.lang, 'fav_add')}">${t(c.lang, fav ? 'fav_del' : 'fav_add')}</button></form></div></div>
<dl class="facts">${facts.map(([k, v]) => html`<div><dt>${t(c.lang, k)}</dt><dd>${v}</dd></div>`)}${b.isbn ? html`<div><dt>ISBN</dt><dd>${b.isbn}</dd></div>` : ''}</dl>
${b.defects ? html`<h2>Дефекты</h2><p class="pre">${b.defects}</p>` : html`<p class="note">Отдельного описания дефектов нет. Рассмотрите снимки или спросите нас: ${setting('phone')}.</p>`}
${b.descr ? html`<h2>${t(c.lang, 'descr')}</h2><p class="pre">${b.descr}</p>` : ''}</div></article>
${rel.length ? html`<section class="sec"><div class="sec-h"><h2>${t(c.lang, 'related')}</h2></div>${cards(c, rel)}</section>` : ''}`) });
});
const fmt = n => String(Math.round(n * 10) / 10).replace('.', ',');

// ---------- корзина и избранное ----------
const bookId = f => int(f.id, 1) || (() => { throw new UserError('Не указана книга'); })();
route('POST', '/cart/add', async c => { limit('cart', c.ip, 120, 60); const f = await c.form(), id = bookId(f), cur = get('SELECT qty FROM cart_items WHERE visitor=? AND book_id=?', c.visitor, id); if (!cur) ord.setQty(c.visitor, id, 1); c.wantsJson ? c.json({ n: ord.cartCount(c.visitor), text: cur ? 'Книга уже в корзине' : 'Книга в корзине' }) : c.redirect('/cart'); });
route('POST', '/cart/set', async c => { const f = await c.form(); ord.setQty(c.visitor, bookId(f), int(f.qty, 0, 999) ?? 0); c.redirect('/cart'); });
route('POST', '/favorites/toggle', async c => { limit('fav', c.ip, 120, 60); const id = bookId(await c.form()), had = run('DELETE FROM favorites WHERE visitor=? AND book_id=?', c.visitor, id).changes; if (!had && get("SELECT 1 FROM books WHERE id=? AND status='published'", id)) run('INSERT INTO favorites VALUES(?,?,?)', c.visitor, id, now()); c.wantsJson ? c.json({ on: !had, text: had ? 'Убрали из избранного' : 'Добавили в избранное' }) : c.redirect('/favorites'); });
route('GET', '/favorites', c => { const l = all(`SELECT ${cat.CARD} FROM favorites f JOIN books b ON b.id=f.book_id WHERE f.visitor=? AND b.status='published' ORDER BY f.at DESC`, c.visitor); page(c, { title: 'Избранное', noindex: true, body: wrap(html`<h1>${t(c.lang, 'fav')}</h1>${l.length ? cards(c, l) : html`<div class="empty"><p>Здесь появятся книги, которые вы отметите закладкой.</p><p><a class="btn" href="${L(c, '/catalog')}">Открыть каталог</a></p></div>`}`) }); });

const lines = (c, k, edit) => html`<ul class="lines">${k.items.map(i => html`<li class="${i.ok ? '' : 'bad'}"><a class="lc" href="${L(c, '/book/' + i.slug)}" tabindex="-1" aria-hidden="true">${i.cover ? cover(i.cover, { sizes: '64px', color: i.color }) : ''}</a><div><a href="${L(c, '/book/' + i.slug)}">${i.title}</a><br><small>${i.author}</small>${i.ok ? '' : html`<p class="err">${i.stock < 1 || i.status !== 'published' ? 'Книгу уже купили. Уберите её, чтобы оформить остальное.' : `Осталось только ${i.stock}`}</p>`}</div>
<div class="lq">${edit && i.stock > 1 ? html`<form method="post" action="/cart/set">${csrf(c)}<input type="hidden" name="id" value="${i.id}"><label class="sr" for="q${i.id}">Количество</label><input id="q${i.id}" type="number" name="qty" min="1" max="${i.stock}" value="${i.qty}" data-auto><noscript><button class="btn sm">Пересчитать</button></noscript></form>` : i.qty > 1 ? i.qty + ' шт.' : ''}<span class="num">${money(i.price * i.qty)}</span>
${edit ? html`<form method="post" action="/cart/set">${csrf(c)}<input type="hidden" name="id" value="${i.id}"><input type="hidden" name="qty" value="0"><button class="link">Убрать</button></form>` : ''}</div></li>`)}</ul>`;
route('GET', '/cart', c => { const k = ord.cart(c.visitor); page(c, { title: 'Корзина', noindex: true, body: wrap(html`<h1>${t(c.lang, 'cart')}</h1>${k.items.length ? html`${lines(c, k, true)}<div class="sum"><p>Книги: <b>${money(k.total)}</b></p>${k.ok ? html`<a class="btn big" href="${L(c, '/checkout')}">${t(c.lang, 'checkout')}</a>` : html`<p class="err">Уберите недоступные книги, и заказ можно будет оформить.</p>`}</div><p class="note">Книга остаётся на полке, пока вы не оформили заказ.</p>` : html`<div class="empty"><p>Корзина пуста.</p><p><a class="btn" href="${L(c, '/catalog')}">Открыть каталог</a></p></div>`}`, 'narrow') }); });

// ---------- оформление ----------
function checkoutPage(c, f = {}, e) {
  const k = ord.cart(c.visitor); if (!k.items.length) return c.redirect('/cart'); const ms = ord.deliveries(), pm = ord.payMethods(), er = e?.fields || {}, dl = f.delivery || ms[0]?.code;
  const inp = (n, label, o = {}) => html`<div class="field ${er[n] ? 'bad' : ''}"><label for="${n}">${label}${o.opt ? html` <small>если есть</small>` : ''}</label>${o.area ? html`<textarea id="${n}" name="${n}" maxlength="${o.max}" rows="3">${f[n] || ''}</textarea>` : html`<input id="${n}" name="${n}" type="${o.type || 'text'}" autocomplete="${o.ac || 'off'}" maxlength="${o.max || 120}" value="${f[n] || ''}" ${o.req ? raw('required') : ''} ${er[n] ? raw(`aria-invalid="true" aria-describedby="e-${n}"`) : ''}>`}${er[n] ? html`<p class="err" id="e-${n}">${er[n]}</p>` : ''}</div>`;
  const radio = (n, v, tt, note, on, extra = '') => html`<label class="opt"><input type="radio" name="${n}" value="${v}" ${on ? raw('checked') : ''} ${extra}><span><b>${tt}</b>${note ? html`<small>${note}</small>` : ''}</span></label>`;
  const PAY_NOTE = { card: 'Данные карты вводятся на странице банка, к нам они не попадают', kaspi: 'Пришлём счёт на ваш номер в приложении Kaspi.kz', cash: 'Только для самовывоза' };
  page(c, { title: 'Оформление заказа', noindex: true, status: e?.status || 200, body: wrap(html`<h1>Оформление заказа</h1>${e ? html`<p class="alert" role="alert">${e.message}</p>` : ''}
<form method="post" action="/checkout" class="co">${csrf(c)}<input type="hidden" name="idem" value="${f.idem || token(12)}"><input type="hidden" name="total" value="${k.total}">
<div><section><h2>Кому</h2>${inp('name', 'Имя', { ac: 'name', req: 1 })}${inp('phone', 'Телефон', { ac: 'tel', type: 'tel', req: 1, max: 24 })}${inp('email', 'Почта для писем о заказе', { ac: 'email', type: 'email', opt: 1, max: 200 })}</section>
<section><h2>Как получить</h2>${er.delivery ? html`<p class="err">${er.delivery}</p>` : ''}${ms.map(m => radio('delivery', m.code, m.title, [priceText({ ...m, price: ord.deliveryPrice(m, k.total) }), m.note].filter(Boolean).join('. '), dl === m.code, raw(`data-addr="${m.need_address}"`)))}
<div class="addr">${inp('city', 'Город или село', { ac: 'address-level2' })}${inp('address', 'Улица, дом, квартира', { ac: 'street-address', max: 300 })}${inp('postcode', 'Индекс', { ac: 'postal-code', opt: 1, max: 12 })}</div></section>
<section><h2>Как оплатить</h2>${er.pay ? html`<p class="err">${er.pay}</p>` : ''}${pm.map((p, i) => radio('pay', p, ord.PAY_METHOD[p] + (p === 'card' && pay.sandbox() ? ' (учебная оплата)' : ''), PAY_NOTE[p], f.pay ? f.pay === p : i === 0))}</section>
<section>${inp('comment', 'Комментарий к заказу', { area: 1, opt: 1, max: 1000 })}<label class="chk ${er.agree ? 'bad' : ''}"><input type="checkbox" name="agree" value="1" ${f.agree ? raw('checked') : ''} required> <span>Согласен на обработку имени, телефона и адреса, чтобы магазин выполнил заказ. <a href="/privacy" target="_blank">Подробнее</a></span></label>${er.agree ? html`<p class="err">${er.agree}</p>` : ''}</section></div>
<aside class="co-sum">${lines(c, k)}<p>Книги: <b>${money(k.total)}</b></p><button class="btn big">Заказать</button></aside></form>`) });
}
route('GET', '/checkout', c => checkoutPage(c));
route('POST', '/checkout', async c => {
  const f = await c.form(); limit('order', c.ip, 12, 600);
  let o; try { o = ord.createOrder(c.visitor, f); } catch (e) { if (e instanceof UserError) return ord.cart(c.visitor).items.length ? checkoutPage(c, e.status === 409 ? { ...f, idem: undefined } : f, e) : c.redirect('/cart'); throw e; }
  if (o.pay_status === 'pending' && o.fresh) { try { return c.redirect(await pay.start(o)); } catch (e) { if (!(e instanceof UserError)) console.error(e); } }
  c.redirect('/order/' + o.token);
});

// ---------- заказы покупателя ----------
route('GET', '/order/:token', c => {
  const o = ord.byToken(c.p.token); if (!o) throw new UserError('Заказ не найден', 404); const it = ord.itemsOf(o.id), sum = ord.total(o), m = get('SELECT * FROM delivery_methods WHERE code=?', o.delivery);
  c.headers['Referrer-Policy'] = 'no-referrer';
  page(c, { title: 'Заказ ' + o.number, noindex: true, body: wrap(html`<h1>Заказ ${o.number}</h1><p class="lead">${ord.STATUS[o.status]}. ${ord.PAY_STATUS[o.pay_status]}.</p>
${o.pay_method === 'card' && o.pay_status === 'pending' && o.status !== 'cancelled' && sum != null ? html`<div class="payme"><p>К оплате ${money(sum)}${o.reserve_until ? `. Держим книги до ${new Intl.DateTimeFormat('ru-RU', { timeZone: 'Asia/Almaty', hour: '2-digit', minute: '2-digit' }).format(o.reserve_until)}` : ''}.</p><form method="post" action="/order/${o.token}/pay">${csrf(c)}<button class="btn big">Оплатить картой</button></form></div>` : ''}
${o.pay_method === 'kaspi' && o.pay_status === 'unpaid' && o.status !== 'cancelled' ? html`<p class="payme">Счёт придёт в приложение Kaspi.kz на номер ${o.phone.slice(0, 2)} ••• ••• ${o.phone.slice(-4, -2)} ${o.phone.slice(-2)}, когда мы проверим книги.</p>` : ''}
<ul class="lines">${it.map(i => html`<li><span class="lc">${i.cover ? cover(i.cover, { sizes: '64px', color: i.color }) : ''}</span><div>${i.slug ? html`<a href="/book/${i.slug}">${i.title}</a>` : i.title}<br><small>№ ${i.sku}</small></div><div class="lq">${i.qty > 1 ? i.qty + ' шт. ' : ''}<span class="num">${money(i.price * i.qty)}</span></div></li>`)}</ul>
<dl class="facts"><div><dt>Книги</dt><dd>${money(o.goods)}</dd></div><div><dt>${m?.title || 'Доставка'}</dt><dd>${o.delivery_price == null ? 'стоимость сообщим' : o.delivery_price ? money(o.delivery_price) : 'бесплатно'}</dd></div>${sum != null ? html`<div><dt>Всего</dt><dd><b>${money(sum)}</b></dd></div>` : ''}<div><dt>Оплата</dt><dd>${ord.PAY_METHOD[o.pay_method]}</dd></div>${o.track ? html`<div><dt>Номер отправления</dt><dd>${o.track}</dd></div>` : ''}</dl>
<h2>Ход заказа</h2><ol class="events">${ord.eventsOf(o.id).map(e => html`<li><time>${dateRu(e.at, true)}</time> ${e.text}</li>`)}</ol>
${['new', 'confirmed'].includes(o.status) ? html`<details class="cancel"><summary>Отменить заказ</summary><form method="post" action="/order/${o.token}/cancel">${csrf(c)}<p>Книги вернутся на полку, и их сможет купить кто-то другой.</p><button class="btn ghost">Отменить заказ ${o.number}</button></form></details>` : ''}
<p class="note">Сохраните ссылку на эту страницу: по ней заказ откроется с любого устройства.</p>`, 'narrow') });
});
route('POST', '/order/:token/pay', async c => { limit('pay', c.ip, 20, 600); const o = ord.byToken(c.p.token); if (!o) throw new UserError('Заказ не найден', 404); c.redirect(await pay.start(o)); });
route('POST', '/order/:token/cancel', c => { const o = ord.byToken(c.p.token); if (!o) throw new UserError('Заказ не найден', 404); ord.cancel(o, '', 'buyer'); c.redirect('/order/' + o.token); });
const ordersPage = (c, msg) => { const l = all('SELECT * FROM orders WHERE visitor=? ORDER BY id DESC LIMIT 50', c.visitor); page(c, { title: 'Мои заказы', noindex: true, status: msg ? 404 : 200, body: wrap(html`<h1>${t(c.lang, 'orders')}</h1>${l.length ? html`<table class="blist"><thead><tr><th>Заказ</th><th>Дата</th><th>Состояние</th><th>Сумма</th></tr></thead><tbody>${l.map(o => html`<tr><td><a href="/order/${o.token}">${o.number}</a></td><td>${dateRu(o.created_at)}</td><td>${ord.STATUS[o.status]}</td><td class="num">${money(o.goods + (o.delivery_price || 0))}</td></tr>`)}</tbody></table>` : html`<p>С этого устройства заказов ещё не было.</p>`}
<h2>Найти заказ</h2><p>Если заказывали с другого устройства, введите номер заказа и телефон.</p>${msg ? html`<p class="alert" role="alert">${msg}</p>` : ''}<form method="post" action="/orders/find" class="inline">${csrf(c)}<div class="field"><label for="n">Номер заказа</label><input id="n" name="number" placeholder="261224-00000" maxlength="12" required></div><div class="field"><label for="ph">Телефон</label><input id="ph" name="phone" type="tel" maxlength="24" required></div><button class="btn">Найти</button></form>`, 'narrow') }); };
route('GET', '/orders', c => ordersPage(c));
route('POST', '/orders/find', async c => { limit('find', c.ip, 8, 900); const f = await c.form(), o = get('SELECT token FROM orders WHERE number=? AND phone=?', clip(f.number, 12), phoneKz(f.phone) || ''); o ? c.redirect('/order/' + o.token) : ordersPage(c, 'Заказа с таким номером и телефоном нет. Проверьте оба поля.'); });

// ---------- ответы банка и учебный банк ----------
const bankForm = async c => { if (String(c.req.headers['content-type'] || '').startsWith('multipart/')) { const b = (await c.body(200e3)).toString('utf8'), o = {}; for (const m of b.matchAll(/name="([\w-]+)"\r\n(?:[\w-]+:[^\r\n]*\r\n)*\r\n([\s\S]*?)\r\n--/g)) o[m[1]] = m[2]; return o; } return { ...await c.form() }; };
route('POST', '/pay/freedom/check', async c => { limit('bank', c.ip, 300, 60); c.send(await pay.onCheck(await bankForm(c)), { type: 'text/xml; charset=utf-8' }); }, { noCsrf: true });
route('POST', '/pay/freedom/result', async c => { limit('bank', c.ip, 300, 60); const r = pay.onResult(await bankForm(c)); if (!r.ok) console.warn('Банк: отклонён ответ с неверными данными, IP', c.ip); c.send(r.xml, { type: 'text/xml; charset=utf-8', status: r.ok ? 200 : 400 }); }, { noCsrf: true });
route('GET', '/test-bank/:ref', c => { const p = pay.sandboxPayment(c.p.ref); if (!p) throw new UserError('Нет такого платежа', 404); page(c, { title: 'Учебная оплата', noindex: true, body: wrap(html`<h1>Учебная оплата</h1><p>Это проверочная страница вместо банка. Деньги не списываются, данные карты вводить не нужно.</p><p class="lead">Заказ ${p.number}, ${money(p.amount)}</p><form method="post" class="inline">${csrf(c)}<button class="btn big" name="ok" value="1">Оплата прошла</button><button class="btn ghost big" name="ok" value="0">Банк отказал</button></form>`, 'narrow') }); });
route('POST', '/test-bank/:ref', async c => { const p = pay.sandboxPayment(c.p.ref); if (!p) throw new UserError('Нет такого платежа', 404); await pay.sandboxFinish(p, (await c.form()).ok === '1'); c.redirect('/order/' + p.token); });

// ---------- справочные страницы ----------
route('GET', '/about', c => page(c, { title: 'О магазине: ' + setting('shop_name'), descr: setting('about_short'), canonical: '/about', ld: [crumbsLd([['О магазине']])], body: wrap(html`${crumbs(c, [['О магазине']])}<h1>О магазине</h1><p class="lead pre">${setting('about')}</p><dl class="facts"><div><dt>Адрес</dt><dd>${setting('address')}</dd></div><div><dt>Телефон</dt><dd><a href="tel:${setting('phone').replace(/[^+\d]/g, '')}">${setting('phone')}</a></dd></div><div><dt>Почта</dt><dd><a href="mailto:${setting('email')}">${setting('email')}</a></dd></div><div><dt>Часы работы</dt><dd class="pre">${setting('hours')}</dd></div>${setting('legal') ? html`<div><dt>Продавец</dt><dd class="pre">${setting('legal')}</dd></div>` : ''}</dl>`, 'narrow') }));
route('GET', '/delivery', c => page(c, { title: 'Доставка и оплата: ' + setting('shop_name'), descr: 'Как получить и оплатить книги: самовывоз в Алматы, курьер, почта по Казахстану.', canonical: '/delivery', ld: [crumbsLd([['Доставка и оплата']])], body: wrap(html`${crumbs(c, [['Доставка и оплата']])}<h1>${t(c.lang, 'delivery')}</h1><h2>Как получить</h2><dl class="facts">${ord.deliveries().map(m => html`<div><dt>${m.title}</dt><dd>${priceText(m)}${m.note ? html`<br><small>${m.note}</small>` : ''}</dd></div>`)}</dl><h2>Как оплатить</h2><ul>${ord.payMethods().map(p => html`<li>${ord.PAY_METHOD[p]}${p === 'cash' ? ', только при самовывозе' : ''}</li>`)}</ul>${setting('returns') ? html`<h2>Возврат</h2><p class="pre">${setting('returns')}</p>` : ''}`, 'narrow') }));
route('GET', '/privacy', c => page(c, { title: 'Личные данные: ' + setting('shop_name'), canonical: '/privacy', body: wrap(html`<h1>Личные данные</h1><p class="pre">${setting('privacy')}</p>`, 'narrow') }));

// ---------- поисковикам ----------
route('GET', '/robots.txt', c => c.send(cfg.live ? `User-agent: *\nDisallow: /cart\nDisallow: /checkout\nDisallow: /order\nDisallow: /favorites\nDisallow: /admin\nDisallow: /*?*q=\nDisallow: /*?*sort=\nDisallow: /*?*view=\n\nSitemap: ${cfg.base}/sitemap.xml\n` : 'User-agent: *\nDisallow: /\n', { type: 'text/plain; charset=utf-8' }));
const SM = 20000, xml = (c, s) => c.send('<?xml version="1.0" encoding="UTF-8"?>\n' + s, { type: 'application/xml; charset=utf-8', headers: { 'Cache-Control': 'public, max-age=3600' } }), day = ts => new Date(ts).toISOString().slice(0, 10);
route('GET', '/sitemap.xml', c => { const n = Math.ceil(get("SELECT count(*) n FROM books WHERE status='published' AND stock>0").n / SM) || 1; xml(c, `<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><sitemap><loc>${cfg.base}/sitemap-pages.xml</loc></sitemap>${Array.from({ length: n }, (_, i) => `<sitemap><loc>${cfg.base}/sitemap-books-${i + 1}.xml</loc></sitemap>`).join('')}</sitemapindex>`); });
route('GET', '/sitemap-pages.xml', c => { const u = ['/', '/shelves', '/catalog', '/collections', '/about', '/delivery', ...catCounts().map(k => '/category/' + k.slug), ...all("SELECT DISTINCT c.slug FROM categories c JOIN books b ON b.category_id=c.id WHERE c.parent_id IS NOT NULL AND b.status='published' AND b.stock>0").map(k => '/category/' + k.slug), ...all('SELECT slug FROM collections WHERE visible=1').map(k => '/collection/' + k.slug), ...all("SELECT DISTINCT a.slug FROM authors a JOIN book_authors ba ON ba.author_id=a.id JOIN books b ON b.id=ba.book_id WHERE b.status='published' AND b.stock>0 LIMIT 20000").map(k => '/author/' + k.slug)]; xml(c, `<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${u.map(p => `<url><loc>${cfg.base}${p}</loc></url>`).join('')}</urlset>`); });
route('GET', '/sitemap-books-:n.xml', c => { const n = int(c.p.n, 1, 999); if (!n) throw new UserError('Нет такой страницы', 404); xml(c, `<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:image="http://www.google.com/schemas/sitemap-image/1.1">${all("SELECT slug,updated_at,cover FROM books WHERE status='published' AND stock>0 ORDER BY id LIMIT ? OFFSET ?", SM, (n - 1) * SM).map(b => `<url><loc>${cfg.base}/book/${b.slug}</loc><lastmod>${day(b.updated_at)}</lastmod>${b.cover ? `<image:image><image:loc>${cfg.base}${url(b.cover, 800, 'jpg')}</image:loc></image:image>` : ''}</url>`).join('')}</urlset>`); });
route('GET', '/manifest.webmanifest', c => c.send(JSON.stringify({ name: setting('shop_name'), short_name: 'Полки', start_url: '/', display: 'standalone', background_color: '#22362f', theme_color: '#22362f', icons: [{ src: asset('img/icon.png'), sizes: '256x256', type: 'image/png' }] }), { type: 'application/manifest+json' }));
route('GET', '/favicon.ico', c => c.redirect(asset('img/icon.png'), 302));
route('GET', '/health', c => { get('SELECT 1'); c.json({ ok: true }); });
/** Подсказки поиска */
route('GET', '/api/suggest', c => { limit('sug', c.ip, 240, 60); const q = clip(c.q.get('q'), 80); if (norm(q).length < 2) return c.json([]); c.json(cat.find({ q }, { limit: 7 }).map(b => ({ u: '/book/' + b.slug, t: b.title, a: b.author, p: b.price ? money(b.price) : '', i: b.cover ? url(b.cover, 200) : '' }))); });
