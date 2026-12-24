import { cfg, VERSION } from './config.js';
import { html, raw, jsonSafe, money, plural, UserError, _, lang } from './util.js';
import { asset } from './http.js';
import { setting, get } from './db.js';
import { cartCount } from './orders.js';
import { srcset, url } from './photos.js';
import { t, LOCALES, clientDict } from './i18n.js';

export const activeLocales = () => ['ru', ...setting('locales').split(',').filter(l => l !== 'ru' && LOCALES.includes(l))];
export const L = (c, p) => (c.lang && c.lang !== 'ru' ? '/' + c.lang : '') + p;
export const icon = {
  cart: raw('<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 9h14l-1.4 10.5H6.4zM8.5 9 11 4M15.5 9 13 4"/></svg>'),
  fav: raw('<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 3.5h10v17l-5-4-5 4z"/></svg>'),
  find: raw('<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="10.5" cy="10.5" r="6"/><path d="m15 15 5.5 5.5"/></svg>'),
  menu: raw('<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M4 12h16M4 17h16"/></svg>')
};
/** Тексты владельца: перевод берётся из поля «…, по-казахски», потом из словаря, иначе показывается русский. */
export const sett = (k, d = '') => { const l = lang(), v = setting(k, d); return l === 'ru' ? v : setting(k + '_' + l) || _(v); };
/** Название раздела, шкафа или подборки на языке страницы. */
export const nm = (o, k = 'name') => lang() === 'ru' ? o[k] : o[k + '_' + lang()] || _(o[k]);
export const csrf = c => html`<input type="hidden" name="_csrf" value="${c.csrf}">`;

/** Обложка: лёгкий WebP нужной ширины и JPG для старых браузеров. */
export function cover(key, { w = 520, h = 800, sizes = '200px', alt = '', eager = false, color, cls = '' } = {}) {
  return html`<picture><source type="image/webp" srcset="${srcset(key, w)}" sizes="${sizes}"><img class="${cls}" src="${url(key, 800, 'jpg')}" width="${w}" height="${h}" alt="${alt}" ${eager ? raw('fetchpriority="high"') : raw('loading="lazy" decoding="async"')} style="background:${color || '#8a8175'}"></picture>`;
}

/** Книга в списке. Высота и ширина обложки идут от настоящих миллиметров, поэтому книги видны в одном масштабе. */
export function card(c, b, { eager } = {}) {
  const h = b.h || 210, w = b.w || 140, k = Math.min(1, 262 / h);
  return html`<li class="vol"><a class="vol-a" href="${L(c, '/book/' + b.slug)}">
    <span class="vol-stand"><span class="vol-cover" style="--h:${(h * k).toFixed(0)};--w:${(w * k).toFixed(0)};--t:${b.t || 30}">${b.cover ? cover(b.cover, { sizes: '(max-width:600px) 34vw, 180px', eager, color: b.color }) : html`<span class="nocover" style="background:${b.color || '#6c6a62'}">${b.title}</span>`}</span></span>
    <span class="vol-t">${b.title}</span></a>
    ${b.author ? html`<span class="vol-au">${b.author}</span>` : ''}
    <span class="vol-p">${b.stock < 1 ? t(c.lang, 'sold') : b.price ? money(b.price) : t(c.lang, 'ask_price')}</span></li>`;
}
export const cards = (c, list, o = {}) => html`<ul class="vols">${list.map((b, i) => card(c, b, { eager: o.eager && i < 4 }))}</ul>`;

export function crumbs(c, list) {
  return html`<nav class="crumbs" aria-label="Путь"><ol><li><a href="${L(c, '/')}">${t(c.lang, 'home')}</a></li>${list.map(([n, u]) => html`<li>${u ? html`<a href="${L(c, u)}">${n}</a>` : html`<span aria-current="page">${n}</span>`}</li>`)}</ol></nav>`;
}
export const crumbsLd = list => ({ '@type': 'BreadcrumbList', itemListElement: [[_('Главная'), '/'], ...list].map(([name, u], i) => ({ '@type': 'ListItem', position: i + 1, name, ...(u ? { item: cfg.base + u } : {}) })) });

export function page(c, { title, descr = '', canonical, outer, body, ld, image, noindex, cls = '', scripts = [], status, room, ogType }) {
  const shop = sett('shop_name', 'Геометрия Полки'), n = c.noVisitor ? 0 : cartCount(c.visitor), can = outer || canonical && cfg.base + L(c, canonical), loc = activeLocales();
  const nav = [['/shelves', 'shelves'], ['/catalog', 'catalog'], ['/collections', 'collections'], ['/about', 'about']], other = l => (l === 'ru' ? '' : '/' + l) + (c.route || '/') + c.url.search;
  const robots = noindex || !cfg.live; // тестовый магазин поисковикам не показываем
  c.send(html`<!doctype html><html lang="${c.lang}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>${title}</title>${descr ? html`<meta name="description" content="${descr}">` : ''}${robots ? html`<meta name="robots" content="noindex">` : ''}
${can ? html`<link rel="canonical" href="${can}">` : ''}${canonical && !outer && loc.length > 1 ? [...loc, 'x-default'].map(l => html`<link rel="alternate" hreflang="${l}" href="${cfg.base + (l === 'ru' || l === 'x-default' ? '' : '/' + l) + canonical}">`) : ''}
<meta property="og:site_name" content="${shop}"><meta property="og:title" content="${title}"><meta property="og:type" content="${ogType || 'website'}"><meta property="og:locale" content="${{ ru: 'ru_KZ', kk: 'kk_KZ', en: 'en_US' }[c.lang]}">${descr ? html`<meta property="og:description" content="${descr}">` : ''}${can ? html`<meta property="og:url" content="${can}">` : ''}${image ? html`<meta property="og:image" content="${cfg.base + image}"><meta name="twitter:card" content="summary_large_image">` : ''}
<meta name="theme-color" content="${room ? '#22362f' : '#ffffff'}"><link rel="icon" href="${asset('img/icon.png')}"><link rel="manifest" href="/manifest.webmanifest">
<link rel="preload" href="${asset('fonts/sans-cyrillic-400.woff2').split('?')[0]}" as="font" type="font/woff2" crossorigin><link rel="preload" href="${asset('fonts/std-cyrillic-400.woff2').split('?')[0]}" as="font" type="font/woff2" crossorigin>
<link rel="stylesheet" href="${asset('css/shop.css')}">${ld ? html`<script type="application/ld+json">${jsonSafe({ '@context': 'https://schema.org', '@graph': ld })}</script>` : ''}
<script src="${asset('js/shop.js')}" defer></script>${scripts.map(s => html`<script src="${asset(s)}" defer></script>`)}</head>
<body class="${cls}" data-csrf="${c.csrf}"><a class="skip" href="#main">К содержанию</a>
${cfg.live ? '' : html`<p class="testbar">Тестовый режим: заказы и оплата учебные</p>`}
<header class="top"><div class="top-in"><a class="brand" href="${L(c, '/')}">${shop}</a>
<nav class="nav" aria-label="Разделы">${nav.map(([u, k]) => html`<a href="${L(c, u)}" ${c.route.startsWith(u) ? raw('aria-current="page"') : ''}>${t(c.lang, k)}</a>`)}</nav>
<form class="find" action="${L(c, '/catalog')}" role="search"><input type="search" name="q" placeholder="${t(c.lang, 'search_ph')}" aria-label="${t(c.lang, 'search')}" value="${c.route === '/catalog' ? c.q.get('q') || '' : ''}" maxlength="120" autocomplete="off"><button aria-label="${t(c.lang, 'search')}">${icon.find}</button></form>
${loc.length > 1 ? html`<p class="langs">${loc.map(l => html`<a href="${other(l)}" lang="${l}" hreflang="${l}" aria-label="${{ ru: 'Русский', kk: 'Қазақша', en: 'English' }[l]}" ${l === c.lang ? raw('aria-current="true"') : ''}>${{ ru: 'Рус', kk: 'Қаз', en: 'Eng' }[l]}</a>`)}</p>` : ''}
<a class="ico" href="${L(c, '/favorites')}" title="${t(c.lang, 'fav')}" aria-label="${t(c.lang, 'fav')}">${icon.fav}</a>
<a class="ico" href="${L(c, '/cart')}" title="${t(c.lang, 'cart')}" aria-label="${t(c.lang, 'cart')}, ${n}">${icon.cart}<b class="cart-n" ${n ? '' : raw('hidden')}>${n}</b></a></div></header>
<main id="main">${body}</main>
<footer class="foot"><div class="foot-in"><div><p class="foot-brand">${shop}</p><p>${sett('about_short')}</p></div>
<div><p><a href="tel:${setting('phone').replace(/[^+\d]/g, '')}">${setting('phone')}</a><br><a href="mailto:${setting('email')}">${setting('email')}</a></p><p>${sett('address')}</p></div>
<ul><li><a href="${L(c, '/catalog')}">${t(c.lang, 'catalog')}</a></li><li><a href="${L(c, '/delivery')}">${t(c.lang, 'delivery')}</a></li><li><a href="${L(c, '/orders')}">${t(c.lang, 'orders')}</a></li><li><a href="${L(c, '/about')}">${t(c.lang, 'about')}</a></li>${setting('terms') ? html`<li><a href="${L(c, '/terms')}">Договор с покупателем</a></li>` : ''}<li><a href="${L(c, '/privacy')}">Личные данные</a></li></ul>
</div></footer>
${c.lang !== 'ru' ? html`<script type="application/json" id="gp-i18n">${jsonSafe(clientDict(c.lang))}</script>` : ''}<div class="toast" role="status" aria-live="polite" hidden></div></body></html>`, { status: status || 200 });
}

export function errorPage(c, e) {
  const known = e instanceof UserError; if (!known) console.error(new Date().toISOString(), c.req.method, c.path, e);
  const status = known ? e.status : 500, text = _(known ? e.message : 'Что-то сломалось у нас. Мы уже записали ошибку, попробуйте ещё раз.'); if (e.fields) for (const k of Object.keys(e.fields)) e.fields[k] = _(e.fields[k]);
  if (e.retry) c.headers['Retry-After'] = String(e.retry);
  if (c.wantsJson || c.path.startsWith('/api/') || c.path.startsWith('/admin/api/')) return c.json({ error: text, fields: e.fields }, status);
  c.lang ||= 'ru'; c.route ||= '/'; c.noVisitor = !c.cookies?.gp_v;
  page(c, { title: text, noindex: true, status, body: html`<div class="wrap narrow"><h1>${status === 404 ? _('Такой страницы нет') : text}</h1><p>${status === 404 ? _('Возможно, книгу продали или ссылка набрана с ошибкой.') : _('Вернитесь назад и попробуйте снова.')}</p><p><a class="btn" href="${L(c, '/catalog')}">Открыть каталог</a></p></div>` });
}
export { t, money, plural };
