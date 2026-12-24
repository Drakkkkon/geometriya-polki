import crypto from 'node:crypto';
import { AsyncLocalStorage } from 'node:async_hooks';
import { localize, say } from './i18n.js';

/** Язык страницы, которая сейчас собирается. Русский: ничего не переводится и не проверяется. */
export const locale = new AsyncLocalStorage(); export const lang = () => locale.getStore() || 'ru';
/** Перевод строки, собранной в программе: _('В наличии {0}', 5). Чего нет в словаре, остаётся русским. */
export const _ = (ru, ...v) => say(lang(), ru, v);


// ---------- безопасная вёрстка: всё, что вставлено в html`…`, экранируется само ----------
class Raw { constructor(s) { this.s = s; } toString() { return this.s; } }
export const raw = s => new Raw(String(s));
export const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const put = v => v == null || v === false || v === true ? '' : v instanceof Raw ? v.s : Array.isArray(v) ? v.map(put).join('') : esc(v);
/** Неизменные куски шаблона переводятся по словарю сами, вставленные значения (названия книг, имена) никогда. */
export function html(parts, ...vals) { const l = lang(); if (l !== 'ru') parts = localize(parts, l); let s = parts[0]; for (let i = 0; i < vals.length; i++) s += put(vals[i]) + parts[i + 1]; return new Raw(s); }
/** JSON внутри <script type="application/json">: закрывающий тег и разделители строк обезврежены. */
export const jsonSafe = v => raw(JSON.stringify(v).replace(/</g, '\\u003c').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029'));

const TR = { а:'a',б:'b',в:'v',г:'g',д:'d',е:'e',ё:'e',ж:'zh',з:'z',и:'i',й:'y',к:'k',л:'l',м:'m',н:'n',о:'o',п:'p',р:'r',с:'s',т:'t',у:'u',ф:'f',х:'h',ц:'ts',ч:'ch',ш:'sh',щ:'sch',ъ:'',ы:'y',ь:'',э:'e',ю:'yu',я:'ya',
  ә:'a',ғ:'g',қ:'k',ң:'n',ө:'o',ұ:'u',ү:'u',һ:'h',і:'i' };
export const slugify = (s, max = 70) => {
  let r = String(s).toLowerCase().replace(/[а-яёәғқңөұүһі]/g, c => TR[c] ?? '').normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  if (r.length > max) r = r.slice(0, max).replace(/-[^-]*$/, ''); return r || 'x';
};
export const norm = s => String(s ?? '').toLowerCase().replace(/ё/g, 'е');

// ---------- поиск на разных языках ----------
const KK = { ә: 'а', ғ: 'г', қ: 'к', ң: 'н', ө: 'о', ұ: 'у', ү: 'у', һ: 'х', і: 'и' }, OLD = { ѣ: 'е', і: 'и', ѳ: 'ф', ѵ: 'и' };
const EN = "qwertyuiop[]asdfghjkl;'zxcvbnm,.`", RU = 'йцукенгшщзхъфывапролджэячсмитьбюё';
/** Упрощённая латиница: разные способы записи одного звука сводятся к одному виду.
    Чехов: chekhov, chehov → chehov. Абай: abay, abai → abai. Нұрпейісов: nurpeisov. Служит только для поиска, на экране не появляется. */
export const latin = s => String(s).toLowerCase().replace(/[а-яёәғқңөұүһі]/g, c => TR[c] ?? '').replace(/[şšș]/g, 'sh').replace(/[çč]/g, 'ch').replace(/ž/g, 'zh').replace(/ı/g, 'i').normalize('NFKD').replace(/[\u0300-\u036f'’ʹ]/g, '')
  .replace(/kh/g, 'h').replace(/shch|sch/g, 'sh').replace(/dzh|dj|j/g, 'zh').replace(/gh/g, 'g').replace(/tz/g, 'ts').replace(/c(?=[eiyv])/g, 'ts').replace(/c(?!h)/g, 'k').replace(/q/g, 'k').replace(/w/g, 'v').replace(/x/g, 'ks').replace(/[iy]+/g, 'i').replace(/\bie/g, 'e').replace(/[^a-z0-9]+/g, ' ').trim();
const plain = s => norm(s).replace(/[әғқңөұүһі]/g, c => KK[c]).replace(/[ѣѳѵ]/g, c => OLD[c]).replace(/ъ(?![\p{L}])/gu, '');
/** Дополнительные слова для указателя: казахские буквы упрощены, дореволюционные заменены, всё повторено латиницей. */
export const altText = s => [...new Set([...plain(s).split(/[^\p{L}\p{N}]+/u), ...latin(s).split(' ')])].filter(Boolean).join(' ');
/** Варианты одного слова запроса. */
export function altQuery(w) {
  const out = new Set(); if (/[^\x00-\x7f]/.test(w)) { out.add(plain(w)); out.add(latin(w)); } else { out.add(latin(w)); const k = [...w].map(c => RU[EN.indexOf(c)] ?? c).join(''); if (/^[а-яё\d]+$/.test(k) && /[аеиоуыэюяё]/.test(k)) { out.add(plain(k)); } }
  return [...out].map(x => x.replace(/[^\p{L}\p{N}]/gu, '')).filter(x => x.length > 1);
}
export const money = n => String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, '\u00a0') + '\u00a0₸';
/** Слово при числе. Казахскому и английскому хватает одной или двух форм из словаря. */
export const plural = (n, a, b, c) => { const l = lang(); if (l === 'kk') return say('kk', a, []); if (l === 'en') return say('en', n === 1 ? a : c, []); const m = n % 100, k = n % 10; return m > 10 && m < 20 ? c : k === 1 ? a : k > 1 && k < 5 ? b : c; };
export const int = (v, min = 0, max = 2147483647) => { const s = String(v ?? '').replace(/[\s\u00a0]/g, ''); if (!/^\d{1,10}$/.test(s)) return null; const n = +s; return n >= min && n <= max ? n : null; };
export const clip = (s, n) => String(s ?? '').replace(/\u0000/g, '').trim().slice(0, n);
export const token = (n = 24) => crypto.randomBytes(n).toString('base64url');
export const sha256 = b => crypto.createHash('sha256').update(b).digest('hex');
export const same = (a, b) => { const x = Buffer.from(String(a)), y = Buffer.from(String(b)); return x.length === y.length && crypto.timingSafeEqual(x, y); };
export const dateRu = (ts, time = false) => new Intl.DateTimeFormat({ ru: 'ru-RU', kk: 'kk-KZ', en: 'en-GB' }[lang()], { timeZone: 'Asia/Almaty', day: 'numeric', month: 'long', year: 'numeric', ...(time ? { hour: '2-digit', minute: '2-digit' } : {}) }).format(ts);

// ---------- ISBN ----------
export function isbn13(input) {
  const s = String(input ?? '').toUpperCase().replace(/[^0-9X]/g, '');
  if (/^97[89]\d{10}$/.test(s)) { let t = 0; for (let i = 0; i < 13; i++) t += +s[i] * (i % 2 ? 3 : 1); return t % 10 ? null : s; }
  if (/^\d{9}[\dX]$/.test(s)) {
    let t = 0; for (let i = 0; i < 10; i++) t += (s[i] === 'X' ? 10 : +s[i]) * (10 - i); if (t % 11) return null;
    const b = '978' + s.slice(0, 9); let k = 0; for (let i = 0; i < 12; i++) k += +b[i] * (i % 2 ? 3 : 1); return b + ((10 - k % 10) % 10);
  }
  return null;
}
/** Казахстанский мобильный или городской номер → +7XXXXXXXXXX */
export function phoneKz(input) {
  let d = String(input ?? '').replace(/\D/g, ''); if (d.length === 10) d = '7' + d; if (d.length === 11 && d[0] === '8') d = '7' + d.slice(1);
  return /^7[0-9]{10}$/.test(d) ? '+' + d : null;
}
export const emailOk = s => /^[^\s@<>"',;]{1,64}@[a-z0-9.-]{1,190}\.[a-z]{2,24}$/i.test(s);
export class UserError extends Error { constructor(msg, status = 400) { super(msg); this.status = status; } }
