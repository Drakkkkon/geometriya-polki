/* Языки витрины. Русский текст пишется прямо в шаблонах, казахский и английский лежат в i18n-dict.js: русская строка → [казахская, английская].
   Обе версии переведены полностью (это проверяет тест), но по умолчанию выключены: до включения (Настройки → Языки) их должен прочитать носитель языка. */
import { DICT, CLIENT } from './i18n-dict.js';

const D = {
  shelves: ['Шкафы', 'Шкафтар', 'Bookcases'], catalog: ['Каталог', 'Каталог', 'Catalogue'], collections: ['Подборки', 'Топтамалар', 'Selections'], about: ['О магазине', 'Дүкен туралы', 'About'],
  search: ['Поиск', 'Іздеу', 'Search'], search_ph: ['Название, автор или ISBN', 'Атауы, авторы немесе ISBN', 'Title, author or ISBN'], cart: ['Корзина', 'Себет', 'Basket'], fav: ['Избранное', 'Таңдаулылар', 'Saved'], orders: ['Мои заказы', 'Тапсырыстарым', 'My orders'],
  add: ['В корзину', 'Себетке', 'Add to basket'], in_cart: ['Уже в корзине', 'Себетте', 'In your basket'], fav_add: ['В избранное', 'Таңдаулыға қосу', 'Save'], fav_del: ['Убрать из избранного', 'Таңдаулыдан алу', 'Remove from saved'],
  ask_price: ['Цена по запросу', 'Бағасын сұраңыз', 'Price on request'], sold: ['Продана', 'Сатылды', 'Sold'], one: ['Один экземпляр', 'Бір дана', 'One copy'],
  author: ['Автор', 'Авторы', 'Author'], publisher: ['Издательство', 'Баспа', 'Publisher'], year: ['Год издания', 'Шыққан жылы', 'Year'], pages: ['Страниц', 'Бет саны', 'Pages'], size: ['Размер', 'Өлшемі', 'Size'], binding: ['Переплёт', 'Мұқабасы', 'Binding'], lang: ['Язык', 'Тілі', 'Language'], cond: ['Состояние', 'Күйі', 'Condition'], sku: ['Номер в каталоге', 'Каталог нөмірі', 'Catalogue no.'], price: ['Цена', 'Бағасы', 'Price'], genre: ['Раздел', 'Бөлім', 'Section'],
  sort: ['Сначала', 'Алдымен', 'Sort'], show: ['Показать', 'Көрсету', 'Show'], reset: ['Сбросить всё', 'Тазалау', 'Clear all'], filters: ['Отбор книг', 'Кітаптарды іріктеу', 'Filters'], newest: ['Новые поступления', 'Жаңа түскендер', 'New arrivals'], related: ['Похожие книги', 'Ұқсас кітаптар', 'Similar books'],
  checkout: ['Оформить заказ', 'Тапсырыс беру', 'Checkout'], delivery: ['Доставка и оплата', 'Жеткізу және төлем', 'Delivery and payment'], home: ['Главная', 'Басты бет', 'Home'], descr: ['О книге', 'Кітап туралы', 'About the book'],
  pubcity: ['Город издания', 'Шыққан қаласы', 'Place of publication'], isbn: ['ISBN', 'ISBN', 'ISBN'], weight: ['Вес', 'Салмағы', 'Weight'], volumes: ['Тома', 'Томдары', 'Volumes'], complete: ['Комплектность', 'Жинақтылығы', 'Completeness']
};
export const LOCALES = ['ru', 'kk', 'en'];
export const t = (lang, key) => { const r = D[key]; if (!r) throw new Error('i18n: ' + key); return r[LOCALES.indexOf(lang)] || r[0]; };

// ---------- перевод строк и шаблонов ----------
const IX = { kk: 0, en: 1 }, CYR = /[^<>"]*[А-Яа-яЁё][^<>"]*/g, EDGE = /^([\s.,:;«»()·]*)([\s\S]*?)([\s.,:;«»()·]*)$/, missed = new Set();
const raw = (l, ru) => DICT[ru]?.[IX[l]];
// Строки с {0}: по ним узнаются и готовые сообщения об ошибках, где на месте {0} уже стоит значение.
const PAT = Object.keys(DICT).filter(k => k.includes('{0}')).map(k => [new RegExp('^' + k.replace(/[.*+?^$()|[\]\\]/g, '\\$&').replace(/\{\d\}/g, '([\\s\\S]*?)') + '$'), k]);
const fill = (s, v) => s.replace(/\{(\d)\}/g, (m, i) => v[i] ?? '');
function look(l, ru) { // сначала строка целиком, потом без пробелов по краям, потом без начальных и конечных знаков
  let r = raw(l, ru); if (r != null) return r; for (const re of [/^(\s*)([\s\S]*?)(\s*)$/, /^([\s.,:;«»()·]*)([\s\S]*?)(\s*)$/, EDGE]) { const [, a, m, z] = re.exec(ru); r = m && raw(l, m); if (r != null && r !== '') return a + r + z; } return null;
}
export function say(l, ru, v = []) {
  if (l === 'ru' || typeof ru !== 'string') return fill(String(ru ?? ''), v); let r = look(l, ru);
  if (r == null && !v.length) for (const [re, k] of PAT) { const m = re.exec(ru); if (m) { r = raw(l, k); v = m.slice(1).map(x => look(l, x) ?? x); break; } }
  if (r == null) { if (/[А-Яа-яЁё]/.test(ru)) missed.add(l + '|' + ru); r = ru; } return fill(r, v);
}
const parts = { kk: new WeakMap(), en: new WeakMap() };
/** Переводит неизменные куски шаблона один раз и запоминает. */
export function localize(p, l) { let r = parts[l].get(p); if (!r) parts[l].set(p, r = p.map(s => s.replace(CYR, m => say(l, m)))); return r; }
export const clientDict = l => Object.fromEntries(CLIENT.map(k => [k, say(l, k)]));
/** Для проверки: какие строки попались на страницах без перевода. */
export const untranslated = () => [...missed];
