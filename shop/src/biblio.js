/* Из прочитанного текста собирает сведения о книге. Главный источник: библиографическая карточка на обороте титула
   («Ерашов В. П. Тогда и после: Повести.— М.: Советский писатель, 1988.— 512 с. ISBN …»), затем сам титул. Для каждого поля записано, откуда оно взято.
   Правило: чего не видно, того нет в ответе. Поле, найденное в двух местах, помечается как надёжное. Проверяет и сохраняет человек. */
import { isbn13, clip, norm, latin } from './util.js';

const CITY = { 'м': 'Москва', 'москва': 'Москва', 'moscow': 'Москва', 'л': 'Ленинград', 'ленинград': 'Ленинград', 'лениград': 'Ленинград', 'спб': 'Санкт-Петербург', 'санкт-петербург': 'Санкт-Петербург', 'с-петербург': 'Санкт-Петербург', 'с.-петербург': 'Санкт-Петербург', 'пг': 'Петроград', 'петроград': 'Петроград', 'алматы': 'Алматы', 'алма-ата': 'Алма-Ата', 'алмата': 'Алма-Ата', 'астана': 'Астана', 'нур-султан': 'Нур-Султан', 'нұр-сұлтан': 'Нур-Султан', 'караганда': 'Караганда', 'павлодар': 'Павлодар', 'шымкент': 'Шымкент', 'семей': 'Семей', 'киев': 'Киев', 'к': 'Киев', 'минск': 'Минск', 'мн': 'Минск', 'ташкент': 'Ташкент', 'т': 'Ташкент', 'фрунзе': 'Фрунзе', 'бишкек': 'Бишкек', 'новосибирск': 'Новосибирск', 'екатеринбург': 'Екатеринбург', 'свердловск': 'Свердловск', 'ростов-на-дону': 'Ростов-на-Дону', 'ростов н/д': 'Ростов-на-Дону', 'харьков': 'Харьков', 'х': 'Харьков', 'тбилиси': 'Тбилиси', 'баку': 'Баку', 'ереван': 'Ереван', 'рига': 'Рига', 'таллин': 'Таллин', 'вильнюс': 'Вильнюс', 'london': 'London', 'new york': 'New York' };
const CITY_RE = Object.keys(CITY).sort((a, b) => b.length - a.length).map(x => x.replace(/[.\/]/g, '\\$&')).join('|');
const U = '[А-ЯЁӘҒҚҢӨҰҮҺІA-Z]', L = "[а-яёәғқңөұүһіa-z'’-]", W = `${U}${L}+(?:-${U}${L}+)?`, I1 = `(?:Дж|Дз|Ж|Ch|Th|${U})`, INI = `${I1}\\s*\\.\\s*(?:-?\\s*${I1}\\s*\\.)?`;
const year = (s, max) => { const y = +s; return y >= 1700 && y <= max ? y : null; };
/** Принятые в карточках сокращения издательств. */
const SHORT = [[/^худож(ественная|\.)?\s*лит(ература|-ра|\.)?$/iu, 'Художественная литература'], [/^(дет(ская|\.)?\s*лит(ература|-ра|\.)?|детлит)$/iu, 'Детская литература'], [/^сов(етский|\.)\s*писатель$/iu, 'Советский писатель'], [/^мол(одая|\.)\s*гвардия$/iu, 'Молодая гвардия'], [/^сов(етская|\.)\s*россия$/iu, 'Советская Россия'], [/^просвещ(ение)?\.?$/iu, 'Просвещение'], [/^(гослитиздат|гос\.?\s*изд-во худож\.?\s*лит\p{L}*\.?)$/iu, 'Гослитиздат'], [/^изобраз(ительное|\.)\s*искусство$/iu, 'Изобразительное искусство']];
const house = s => { s = s.replace(/\s*(баспасы|баспа)$/iu, '').trim(); return SHORT.find(x => x[0].test(s))?.[1] || s; };
const tidy = s => String(s || '').replace(/\s+/g, ' ').replace(/^[\s.,:;«»"“”„'—–\-/|•·*]+/, '').replace(/[\s.,:;«"“„'—–\-/|•·*]+$/, '').replace(/^([^«]*)»$/, '$1').trim();

/** Строки в порядке чтения. Кусок соседней страницы справа отбрасывается: на снимках разворота он почти всегда попадает в кадр. */
export function order(lines) {
  const l = lines.filter(x => x.t && x.t.trim()); if (l.length < 2) return l; const wide = l.filter(x => x.w > 0).sort((a, b) => b.w - a.w).slice(0, Math.max(3, Math.ceil(l.length / 4))), left = Math.min(...l.map(x => x.x)), edge = Math.max(...wide.map(x => x.x + x.w)), main = wide.map(x => x.x + x.w / 2).sort((a, b) => a - b)[wide.length >> 1];
  const keep = l.filter(x => !(x.x > main && x.x > left + (edge - left) * .58 && l.some(o => o !== x && o.x + o.w < x.x + 4 && Math.abs(o.y - x.y) < x.h * .9 && o.w > (edge - left) * .3))); const rows = [];
  for (const x of [...keep].sort((a, b) => a.y + a.h / 2 - b.y - b.h / 2)) { const r = rows.at(-1); if (r && Math.abs(r.c - x.y - x.h / 2) < Math.min(r.h, x.h) * .55) { r.l.push(x); } else rows.push({ c: x.y + x.h / 2, h: x.h, l: [x] }); }
  return rows.flatMap(r => r.l.sort((a, b) => a.x - b.x));
}
/** Склеивает строки, убирая переносы: «писа-» + «тель». */
export const join = l => l.reduce((s, x) => { const t = x.t.trim(); return /[\p{L}]-$/u.test(s) && /^\p{Ll}/u.test(t) ? s.slice(0, -1) + t : s + (s ? ' ' : '') + t; }, '').replace(/\s+/g, ' ');

export function isbns(text) {
  const out = []; for (const m of text.replace(/[ОO](?=[\d\-–— ]{3})/g, '0').replace(/[ХхХ](?![\p{L}])/gu, 'X').matchAll(/(?:[IІ1lЇ]?\s?S\s?B\s?N|ІЅВN)[\s:№]*([\dX][\dX\s\-–—.]{8,22})/giu)) { const d = m[1].toUpperCase().replace(/[^\dX]/g, ''); for (const n of [13, 10]) { const i = isbn13(d.slice(0, n)); if (i && !out.includes(i)) { out.push(i); break; } } }
  for (const m of text.matchAll(/(?<!\d)97[89][\s\-–—]?\d{1,5}[\s\-–—]?\d{1,7}[\s\-–—]?\d{1,6}[\s\-–—]?\d(?!\d)/g)) { const i = isbn13(m[0]); if (i && !out.includes(i)) out.push(i); } return out;
}
/** Библиографическая карточка. Возвращает поля или null. */
export function record(text, max = new Date().getFullYear() + 1) {
  const D = '[.,\\s]*[—–\\-]?\\s*', re = new RegExp(`(?:^|[\\s.—–\\-(\\]/])(${CITY_RE})\\s*\\.?\\s*:\\s*([^:]{2,90}?)[,.\\s]+(1[789]\\d\\d|20\\d\\d)\\b(?:\\s*г\\.?)?(?:${D}(\\d{2,4})\\s*(?:\\[\\d+\\]\\s*)?,?\\s*(с|c|бет|б|стр|p)(?![\\p{L}]))?`, 'iu'); let m = re.exec(text), g = {};
  if (m && year(m[3], max)) { g = { city: CITY[m[1].toLowerCase()], publisher: house(tidy(m[2].replace(/^.*;\s*[\p{L}.\-]+\s*:\s*/u, '').replace(/[«»"“”„]/g, '').replace(/^(издательство|изд-во|изд\.|баспасы)\s*/iu, ''))), year: +m[3], pages: m[4] ? +m[4] : undefined }; }
  else { // без двоеточия: «М., Наука, 1981» или «Алматы, Атамұра баспасы, 1995. – 720 бет»
    m = new RegExp(`(?:^|[\\s.—–\\-])(${CITY_RE})\\s*[.,]\\s*[«"“]?([\\p{L}][^,\\d]{2,60}?)[»"”]?,\\s*(1[789]\\d\\d|20\\d\\d)\\b(?:\\s*г\\.?)?(?:${D}(\\d{2,4})\\s*(?:с|c|бет|б|стр)(?![\\p{L}]))?`, 'iu').exec(text); if (!m || !year(m[3], max)) return null; g = { city: CITY[m[1].toLowerCase()], publisher: house(tidy(m[2].replace(/[«»"“”]/g, ''))), year: +m[3], pages: m[4] ? +m[4] : undefined };
  }
  // Перед городом стоят автор и название. Начало карточки: последний заголовок «Фамилия И. О.» или шифр «Е 69».
  let head = text.slice(Math.max(0, m.index - 420), m.index + 1).replace(/\s*[—–-]\s*$/, ''); const cut = [...head.matchAll(new RegExp(`(?:ББК|УДК|БBK|B5K)[^А-ЯЁ]{0,30}|(?<![\\p{L}\\d])${U}\\s?\\d{2,3}(?:\\/\\d+)?(?![\\d\\p{L}])`, 'gu'))].at(-1); const cand = cut ? head.slice(cut.index + cut[0].length) : head;
  // Заголовков с инициалами может быть несколько (художник, переводчик): нужен последний, перед которым не стоит роль.
  const a = [...cand.matchAll(new RegExp(`(?<![\\p{L}])(${W})[,\\s]+(${INI})(?=\\s*\\p{Lu}|\\s*[«"\\d]|\\s*\\p{L}\\s?\\d{2})`, 'gu'))].filter(x => !/(ред|сост|пер|худож\p{L}*|вступ|предисл|ил|коммент|под|и)\.?\s*(с\s+\p{L}+\.?\s*)?$/iu.test(cand.slice(0, x.index)) && cand.length - x.index < 330), hd = a.at(-1);
  let rest = cand.slice(-330); if (hd) { g.author = tidy(`${hd[1]} ${hd[2].replace(/\s*\.\s*/g, '. ')}`).replace(/([А-ЯЁӘҒҚҢӨҰҮҺІA-Z])$/u, '$1.'); rest = cand.slice(hd.index + hd[0].length); }
  else { const full = new RegExp(`(?<![\\p{L}])(${W}),?\\s+(${W}(?:\\s+${W})?)\\s*\\.\\s+(?=\\p{Lu})`, 'u').exec(cand.slice(-200)); if (full) { g.author = tidy(`${full[1]} ${full[2]}`); rest = cand.slice(-200).slice(full.index + full[0].length); } }
  rest = rest.replace(/^[\s.]*\p{L}\s?\d{2,3}(?!\d)/u, ''); const t = tidy(rest.replace(/\s*(?:Пер\.|Перевод|Аударған|Аударган|Ауд\.)\s[\s\S]*$/u, '').split(/\s\/\s|\.\s*[—–-]\s|\s[—–]\s(?=(?:\d|[А-Я]\.|изд))/u)[0].replace(/\[[^\]]*\]/g, '').replace(/\s*\([^)]*(?:ред|сост|құраст)[\s\S]*$/iu, '')); if (t.length > 1 && t.length < 220 && /\p{L}{2}/u.test(t)) g.title = t; return g;
}

const PUB = /(издательств|изд-во|баспасы|баспа\b|пресс\b|«?наука»?|мысль|эксмо|\bаст\b|жазушы|жалын|атам[ұу]ра|рауан|санат|мектеп|қазақстан|молодая гвардия|художественная литература|детская литература|советский писатель|советская россия|просвещение|казгослитиздат|гослитиздат|госиздат|правда|известия|азбука|вече|радуга|прогресс|мир книги|эгмонт|искусство|книга$|современник|астрель|олма|центрполиграф|penguin|press|books)/iu;
const CITY_LINE = new RegExp(`^(?:${Object.keys(CITY).filter(k => k.length > 2).join('|')})(?![\\p{L}])`, 'iu');
const SERVICE = /^(издание|исправлен|дополнен|составил|составитель|перевод|пер\.|художник|оформление|под (общей )?редакцией|редакция|редактор|серия|библиотека|академия наук|институт|министерство|рекомендовано|для (младшего|среднего|старшего)|повесть|повести|роман|романы|рассказы|стихи|очерки|новеллы|документальн|том\b|книга\s(первая|вторая|третья|\d)|издательство|иллюстрац)/iu;
/** Переводчик, редактор и художник стоят на титуле рядом с автором: их имена убираем вместе со строкой, где названа роль. */
const ROLE = /(перев[её]л|перевод|пересказ|аударған|аударган|аударма|редакц|редактор|ред\.|художник|рисунк|иллюстрац|составит|составлен|құрастыр|кұрастыр|предислов|вступительн|вступит|примечан|комментар|суретші|translated|edited|illustrat)/iu;
const dropRoles = l => { const out = []; let on = 0; for (const x of l) { if (ROLE.test(x.t)) { on = 2; continue; } if (on && (NAME.test(x.t) || /^[\p{L}.\-\s,]+ (и|мен|және) [\p{L}.\-\s]+$/u.test(x.t))) { on--; continue; } on = 0; out.push(x); } return out; };
const NAME = new RegExp(`^(?:(?:${INI}\\s*)${W}|${W}\\s+${INI}|${W}\\s+${W}(?:\\s+${W})?|${U}{3,}\\s+${U}{3,}(?:\\s+${U}{3,})?|(?:${INI}\\s*)${U}{3,}|${U}{3,}\\s+${INI}|${W}\\s+${U}{3,}|${U}{3,}\\s+${W}|(?:${W}\\s+)?(?:${W}|${U}{3,})\\s+(?:де|ДЕ|Де|фон|ФОН|ван|ВАН|да|ДА|ди|ДИ|дю|ДЮ|ла|ЛА)\\s+(?:${W}|${U}{3,})|(?:де|Де|ДЕ|Ги де|ГИ ДЕ)\\s+(?:${W}|${U}{3,}))$`, 'u');
/** Титульный лист: крупные строки подряд это название, строка с именем это автор, внизу город, издательство, год. */
export function titlePage(lines, max = new Date().getFullYear() + 1) {
  const l = order(lines).map(x => ({ ...x, t: even(tidy(x.t.replace(/[|_~^=<>{}\[\]\\]/g, ''))) })).filter(x => x.t.length > 1), g = {}, text = l.map(x => x.t).join('\n'); if (!l.length || l.length > 34) return g;
  const clean = text.replace(/\d{4}\s*[-–—]\s*\d{2,4}/g, ' ').replace(/\([^)]*\)/g, ' '), ys = [...clean.matchAll(/(?<!\d)(1[789]\d\d|20\d\d)(?!\d)/g)].map(m => +m[1]).filter(y => y <= max); if (ys.length) g.year = ys.at(-1);
  const pi = l.findIndex(x => PUB.test(x.t)); if (pi >= 0) { let p = l[pi].t; const nx = l[pi + 1]; if (/^государственное издательство$/iu.test(p) && nx) p = cap(p, 1) + ' ' + nx.t.toLowerCase(); else if (/^издательство$/iu.test(p) && nx && !CITY_LINE.test(nx.t)) p = nx.t; g.publisher = tidy(p.replace(CITY_LINE, '').replace(/(?<!\d)(1[789]\d\d|20\d\d)(?!\d)\s*(г\.?|год|жыл)?/g, '').replace(/^\s*(издательство|изд-во)\s*/iu, '').replace(/\s*(баспасы|баспа)$/iu, '').replace(/[«»"“”„]/g, '').replace(/,?\s*г\.\s.*$/iu, '')); g.publisher = house(cap(g.publisher, 1)); if (!g.publisher) delete g.publisher; }
  const ci = l.find(x => CITY_LINE.test(x.t)); if (ci) g.city = CITY[CITY_LINE.exec(ci.t)[0].toLowerCase()];
  const gov = /^государственное издательство$/iu.test(l[pi]?.t || '') ? l[pi + 1] : null, body = dropRoles(l).filter(x => x !== gov && !PUB.test(x.t) && !CITY_LINE.test(x.t) && !/^\W*\d{4}\W*(г|год|жыл)?\.?$/u.test(x.t) && !/ISBN/i.test(x.t) && !SERVICE.test(x.t) && (x.conf ?? 90) > 55 && (x.t.match(/\p{L}/gu) || []).length > x.t.replace(/\s/g, '').length * .7), top = Math.max(0, ...body.map(x => x.h));
  // Имя и фамилия часто стоят двумя строками одной высоты: «ГЕРБЕРТ» / «УЭЛЛС»
  let au = body.find(x => NAME.test(x.t) && x.h < top * 1.01 && body.some(o => o !== x)); if (!au && body.length > 2 && [0, 1].every(i => /^\p{Lu}[\p{L}-]{2,}$/u.test(body[i].t)) && Math.abs(body[0].h - body[1].h) < body[0].h * .25 && body[0].h < top * .9) { au = { ...body[0], t: body[0].t + ' ' + body[1].t, two: body[1] }; } if (au) g.author = cap(au.t);
  const rest = body.filter(x => !au || (x.t !== au.t && x !== au.two && !(au.two && x.t === body[0].t))), h2 = Math.max(0, ...rest.map(x => x.h)), k = rest.findIndex(x => x.h === h2); if (k >= 0) { let a = k, b = k; const fits = (x, y) => x.h >= h2 * .52 && Math.abs(y.y - x.y) < h2 * 4.2; while (a > 0 && fits(rest[a - 1], rest[a])) a--; while (b < rest.length - 1 && fits(rest[b + 1], rest[b])) b++; g.title = clip(rest.slice(a, b + 1).slice(0, 5).map(x => cap(x.t, 1)).join(' '), 300); }
  return g;
}
/** Капитель и рисованный шрифт читаются вперемешку: «худОжеСТвеннОй», «ЖеНСКИЙ». Такую строку считаем набранной прописными. */
const even = s => (s.match(/\p{L}{4,}/gu) || []).some(w => /\p{Ll}\p{Lu}/u.test(w)) ? s.toUpperCase() : s;
const cap = (s, first) => /\p{Ll}{2}/u.test(s) ? s : s.toLowerCase().replace(first ? /^\P{L}*\p{L}/u : /(?<![\p{L}])\p{L}/gu, m => m.toUpperCase());
const sim = (a, b) => { a = latin(norm(a)).replace(/ /g, ''); b = latin(norm(b)).replace(/ /g, ''); if (!a || !b) return 0; const p = Array.from({ length: b.length + 1 }, (_, i) => i); for (let i = 1; i <= a.length; i++) { let q = p[0]; p[0] = i; for (let j = 1; j <= b.length; j++) { const t = p[j]; p[j] = Math.min(p[j] + 1, p[j - 1] + 1, q + (a[i - 1] !== b[j - 1])); q = t; } } return 1 - p[b.length] / Math.max(a.length, b.length); };
export { sim };
const surname = a => { const w = norm(a).match(/\p{L}{3,}/gu) || []; return w; };

/** pages: [{kind, lines}] в порядке съёмки. Возвращает {title, author, …, from: {поле: откуда}, sure: {поле: true}}. */
export function describe(pages, max = new Date().getFullYear() + 1) {
  const g = { from: {}, sure: {} }, put = (k, v, f) => { if (v && !g[k]) { g[k] = v; g.from[k] = f; } }; const MARK = new RegExp(`^(?:(?:ББК|УДК|БBK).{0,34}|${U}\\s?\\d{2,3}(?:\\/\\d+)?|\\d{1,3})$`, 'u'); const P = pages.map(p => { const o = order(p.lines).filter(x => !MARK.test(x.t.trim())), text = join(o); // шифры на полях карточки попадали между автором и названием
    return { ...p, text, rec: record(text, max), dense: o.length }; });
  const codes = P.flatMap(p => isbns(p.lines.map(l => l.t).join('\n'))), freq = codes.reduce((m, c) => m.set(c, (m.get(c) || 0) + 1), new Map()), code = [...freq].sort((a, b) => b[1] - a[1])[0]; if (code) { put('isbn', code[0], 'текст книги'); g.sure.isbn = true; } // контрольная цифра сошлась
  const ri = P.findIndex(p => p.rec && (p.rec.title || p.rec.pages)), r = ri >= 0 ? P[ri].rec : P.find(p => p.rec)?.rec, R = 'карточка на обороте титула'; if (r) for (const k of ['author', 'title', 'publisher', 'city', 'year', 'pages']) put(k, r[k], R);
  const tp = P.filter((p, i) => i !== ri && p.dense < 26).map(p => titlePage(p.lines, max)), t = tp.find(x => x.title && (x.publisher || x.year || x.city)) || tp.find(x => x.title) || {}, T = 'титульный лист';
  if (r) { // сверка двух мест
    if (r.year && P.some((p, i) => i !== ri && new RegExp(`(?<!\\d)${r.year}(?!\\d)`).test(p.text))) g.sure.year = true; if (r.author && P.some((p, i) => i !== ri && surname(r.author).slice(0, 1).some(s => norm(p.text).includes(s)))) g.sure.author = true; if (r.title && P.some((p, i) => i !== ri && p.dense < 26 && sim(t.title || '', r.title.split(/[:.]/)[0]) > .75)) g.sure.title = true; if (r.publisher && t.publisher && sim(r.publisher, t.publisher) > .7) g.sure.publisher = true;
  }
  for (const k of ['title', 'author', 'publisher', 'city', 'year']) put(k, t[k], T);
  if (!g.year) for (const p of P) { const m = /[©Сс(]\s*\)?[^©]{0,80}?(?<!\d)(19\d\d|20\d\d)(?!\d)/u.exec(p.text) || /подписан[оа] (?:в|к) печат[ьи][^\d]{0,12}\d\d?[.\s]\d\d?[.\s](?:(\d{4})|(\d\d))/iu.exec(p.text); if (m) { const y = m[1] ? +m[1] : +m[2] + (+m[2] > max % 100 ? 1900 : 2000); if (year(y, max)) { put('year', y, 'выходные данные'); break; } } }
  const all = P.map(p => p.text).join(' '), kk = (all.match(/[әғқңөұүһі]/giu) || []).length, cy = (all.match(/[а-яё]/giu) || []).length, la = (all.match(/[a-z]/gi) || []).length; if (kk + cy + la > 60) { put('lang', kk > (cy + kk) * .04 ? 'kk' : cy > la ? 'ru' : 'en', 'буквы в тексте'); }
  if (/[ѣѳѵ]|[бвгджзклмнпрстфхцчшщ]ъ(?![\p{L}])/iu.test(all) && cy > 60) { g.old = true; if (g.lang === 'kk') { g.lang = 'ru'; } } return g;
}
