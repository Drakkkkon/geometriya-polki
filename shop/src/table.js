/* Чтение и запись .xlsx и .csv. Разбор листа перенесён из «Геометрии Полки» 1.17 (index.html), чтобы таблица владельца читалась так же, как раньше. */
import JSZip from 'jszip';
import { UserError, clip, int } from './util.js';
import { CONDS, LANGS } from './catalog.js';

const attr = (tag, name) => (new RegExp('(?:^|[\\s<])' + name + '="([^"]*)"').exec(tag) || [])[1] || '';
const unesc = s => s.replace(/&(#x[0-9a-fA-F]+|#\d+|amp|lt|gt|quot|apos);/g, (m, e) => e === 'amp' ? '&' : e === 'lt' ? '<' : e === 'gt' ? '>' : e === 'quot' ? '"' : e === 'apos' ? "'" : safeCp(e[1] === 'x' ? parseInt(e.slice(2), 16) : +e.slice(1))).replace(/_x([0-9A-Fa-f]{4})_/g, (m, h) => String.fromCharCode(parseInt(h, 16)));
const safeCp = n => n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : '';
const colName = i => { let s = ''; i++; while (i > 0) { const m = (i - 1) % 26; s = String.fromCharCode(65 + m) + s; i = Math.floor((i - 1) / 26); } return s; };
const colIndex = ref => { const m = /^[A-Z]{1,3}/.exec(ref); if (!m) return 0; let n = 0; for (const ch of m[0]) n = n * 26 + ch.charCodeAt(0) - 64; return n - 1; };
const texts = seg => { let t = ''; for (const m of seg.replace(/<rPh\b[\s\S]*?<\/rPh>/g, '').matchAll(/<t\b[^>]*>([\s\S]*?)<\/t>/g)) t += unesc(m[1]); return t; };

async function readXlsx(buf) {
  let zip; try { zip = await JSZip.loadAsync(buf); } catch { throw new UserError('Файл не открывается как таблица Excel (.xlsx)'); }
  let size = 0; zip.forEach((_, f) => { size += f._data?.uncompressedSize || 0; }); if (size > 400e6) throw new UserError('Таблица слишком большая');
  const wbf = zip.file('xl/workbook.xml'), rf = zip.file('xl/_rels/workbook.xml.rels'); if (!wbf || !rf) throw new UserError('Это не таблица Excel (.xlsx)');
  const rels = {}; for (const t of (await rf.async('string')).match(/<Relationship\b[^>]*>/g) || []) rels[attr(t, 'Id')] = attr(t, 'Target');
  const sheets = []; for (const t of (await wbf.async('string')).match(/<sheet\b[^>]*>/g) || []) { const id = /\b\w+:id="([^"]*)"/.exec(t), tg = id && rels[id[1]]; if (tg) sheets.push({ name: unesc(attr(t, 'name')), path: tg[0] === '/' ? tg.slice(1) : 'xl/' + tg }); }
  const sst = []; const sf = zip.file('xl/sharedStrings.xml'); if (sf) for (const m of (await sf.async('string')).matchAll(/<si\b[^>]*?(?:\/>|>([\s\S]*?)<\/si>)/g)) sst.push(m[1] ? texts(m[1]) : '');
  const out = [];
  for (const sh of sheets) {
    const f = zip.file(sh.path); if (!f) continue; const xml = await f.async('string'), rows = [];
    for (const r of xml.matchAll(/<row\b[^>]*?(?:\/>|>([\s\S]*?)<\/row>)/g)) {
      if (!r[1]) continue; const cells = [];
      for (const m of r[1].matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
        if (!m[2]) continue; const t = attr(m[1], 't'), ci = colIndex(attr(m[1], 'r')); let v = null; const vm = /<v>([\s\S]*?)<\/v>/.exec(m[2]);
        if (t === 'inlineStr') v = texts(m[2]); else if (vm) v = t === 's' ? sst[+vm[1]] : t === 'str' ? unesc(vm[1]) : t === 'e' ? null : vm[1];
        if (v != null && v !== '' && ci < 200) cells[ci] = String(v);
      }
      if (cells.length) rows.push(Array.from(cells, x => x ?? '')); if (rows.length > 60000) break;
    }
    if (rows.length) out.push({ name: sh.name, rows });
  }
  return out;
}
function readCsv(buf) {
  let s = buf.toString('utf8'); if (s.includes('\ufffd')) s = new TextDecoder('windows-1251').decode(buf); s = s.replace(/^\ufeff/, '');
  const head = s.slice(0, s.indexOf('\n') + 1 || s.length), sep = [';', '\t', ','].sort((a, b) => head.split(b).length - head.split(a).length)[0], rows = []; let row = [], cur = '', q = false;
  for (let i = 0; i < s.length; i++) { const ch = s[i]; if (q) { if (ch === '"') { if (s[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += ch; } else if (ch === '"' && !cur) q = true; else if (ch === sep) { row.push(cur); cur = ''; } else if (ch === '\n') { row.push(cur.replace(/\r$/, '')); rows.push(row); row = []; cur = ''; } else cur += ch; }
  if (cur || row.length) { row.push(cur); rows.push(row); } return [{ name: 'CSV', rows: rows.filter(r => r.some(Boolean)) }];
}
export const readTable = async (buf, name) => /\.csv$|\.txt$/i.test(name) ? readCsv(buf) : readXlsx(buf);

export const FIELDS = { sku: 'Номер книги', title: 'Название', authors: 'Автор', publisher: 'Издательство', year: 'Год', price: 'Цена', stock: 'Количество', isbn: 'ISBN', pages: 'Страниц', binding: 'Переплёт', cond: 'Состояние', defects: 'Дефекты, примечание', h: 'Высота, мм', w: 'Ширина, мм', t: 'Толщина, мм', category: 'Раздел', lang: 'Язык', descr: 'Описание' };
const ROLES = [['sku', /^(код( книги)?|номер|артикул|sku)/], ['authors', /^автор/], ['title', /^(название|наименование)/], ['publisher', /^издательств/], ['year', /^год/], ['price', /^цена/], ['stock', /^(количество|остаток|наличие)/], ['isbn', /^isbn/], ['pages', /(страниц|^стр\.?$)/], ['binding', /^перепл[её]т/], ['defects', /^(состояние.*примечан|дефект)/], ['cond', /^состояние/], ['h', /^высота/], ['w', /^ширина/], ['t', /^(корешок|толщина)/], ['category', /^(раздел|жанр|категория)/], ['lang', /^язык/], ['descr', /^описани/]];
const role = l => (ROLES.find(r => r[1].test(String(l).replace(/\s+/g, ' ').trim().toLowerCase())) || [])[0];
/** Находит строку заголовков и угадывает, какой столбец что значит. */
export function detect(rows) {
  let hi = rows.slice(0, 10).findIndex(r => { const s = r.map(role); return s.includes('title') && (s.includes('sku') || s.includes('authors')); }); if (hi < 0) hi = 0;
  const used = new Set(), head = rows[hi].map((h, i) => String(h).trim() || 'Столбец ' + colName(i)), map = {};
  rows[hi].forEach((h, i) => { const r = role(h); if (r && !used.has(r)) { used.add(r); map[r] = i; } }); return { hi, head, map };
}
const numF = v => { const n = parseFloat(String(v).replace(/\s/g, '').replace(',', '.')); return isFinite(n) && n > 0 && n < 3000 ? n : null; };
/** Строка таблицы → поля книги. Непонятные значения возвращаются как замечания, а не угадываются. */
export function toBook(row, map, cats) {
  const g = k => map[k] == null || map[k] < 0 ? undefined : clip(row[map[k]], k === 'descr' ? 8000 : 1000), d = {}, warn = [];
  const sku = g('sku'); if (sku) d.sku = sku.replace(/\.0+$/, ''); if (g('title')) d.title = g('title').slice(0, 500);
  if (g('authors') !== undefined) d.authors = g('authors').split(/[;,]/).map(s => s.trim()).filter(Boolean); if (g('publisher')) d.publisher = g('publisher');
  const yr = g('year'); if (yr) { const m = /\b(1[4-9]\d\d|20\d\d)\b/.exec(yr); m ? d.year = +m[1] : warn.push('год «' + yr + '»'); }
  const pr = g('price'); if (pr !== undefined) { const n = int(String(pr).replace(/[₸тТtT.]+$/, '').replace(/\.0+$/, '')); if (n) d.price = n; else if (pr && pr !== '0') warn.push('цена «' + pr + '»'); }
  const st = g('stock'); if (st) { const n = int(st.replace(/\.0+$/, ''), 0, 9999); n != null ? d.stock = n : warn.push('количество «' + st + '»'); }
  if (g('pages')) { const n = int(g('pages').replace(/\D.*$/, ''), 1, 20000); n ? d.pages = n : warn.push('страницы'); } if (g('isbn')) d.isbn = g('isbn');
  const b = g('binding'); if (b) { if (/^(тв|hard|7бц)/i.test(b)) d.binding = 'hard'; else if (/^(мяг|обл|soft)/i.test(b)) d.binding = 'soft'; else warn.push('переплёт «' + b + '»'); }
  const cn = g('cond'); if (cn) { const c = CONDS.find(x => x.toLowerCase() === cn.toLowerCase()) || (/^удовл/i.test(cn) ? 'Удовлетворительное' : null); c ? d.cond = c : warn.push('состояние «' + cn + '»'); }
  if (g('defects')) d.defects = g('defects'); if (g('descr')) d.descr = g('descr'); for (const k of ['h', 'w', 't']) if (g(k)) { const n = numF(g(k)); n ? d[k] = n : warn.push(FIELDS[k]); }
  const ct = g('category'); if (ct) { const c = cats.find(x => x.name.toLowerCase() === ct.toLowerCase()); c ? d.category_id = c.id : warn.push('раздел «' + ct + '»'); }
  const lg = g('lang'); if (lg) { const l = Object.entries(LANGS).find(([k, v]) => k === lg.toLowerCase() || v === lg.toLowerCase()); l ? d.lang = l[0] : warn.push('язык «' + lg + '»'); }
  return { d, warn };
}

const x = s => String(s).replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g, '').replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
export async function writeXlsx(sheet, rows) {
  const zip = new JSZip(), H = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n', R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships', M = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main', P = 'http://schemas.openxmlformats.org/package/2006/';
  zip.file('[Content_Types].xml', H + `<Types xmlns="${P}content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>`);
  zip.file('_rels/.rels', H + `<Relationships xmlns="${P}relationships"><Relationship Id="r1" Type="${R}/officeDocument" Target="xl/workbook.xml"/></Relationships>`);
  zip.file('xl/_rels/workbook.xml.rels', H + `<Relationships xmlns="${P}relationships"><Relationship Id="r1" Type="${R}/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="r2" Type="${R}/styles" Target="styles.xml"/></Relationships>`);
  zip.file('xl/workbook.xml', H + `<workbook xmlns="${M}" xmlns:r="${R}"><sheets><sheet name="${x(sheet)}" sheetId="1" r:id="r1"/></sheets></workbook>`);
  zip.file('xl/styles.xml', H + `<styleSheet xmlns="${M}"><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border/></borders><cellStyleXfs count="1"><xf/></cellStyleXfs><cellXfs count="2"><xf/><xf fontId="1" applyFont="1"/></cellXfs></styleSheet>`);
  const cell = (v, r, c) => v == null || v === '' ? '' : typeof v === 'number' ? `<c r="${colName(c)}${r}"><v>${v}</v></c>` : `<c r="${colName(c)}${r}" t="inlineStr"${r === 1 ? ' s="1"' : ''}><is><t xml:space="preserve">${x(v).slice(0, 32000)}</t></is></c>`;
  zip.file('xl/worksheets/sheet1.xml', H + `<worksheet xmlns="${M}"><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><sheetFormatPr defaultRowHeight="15"/><cols>${rows[0].map((_, i) => `<col min="${i + 1}" max="${i + 1}" width="${i === 1 ? 44 : i === 2 ? 28 : 14}" customWidth="1"/>`).join('')}</cols><sheetData>${rows.map((r, i) => `<row r="${i + 1}">${r.map((v, c) => cell(v, i + 1, c)).join('')}</row>`).join('')}</sheetData></worksheet>`);
  return zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
}
/** В CSV значения, похожие на формулы, обезврежены: Excel их не выполнит. */
export const writeCsv = rows => '\ufeff' + rows.map(r => r.map(v => { let s = v == null ? '' : String(v); if (typeof v === 'string' && /^[=+\-@\t\r]/.test(s)) s = "'" + s; return /[;"\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; }).join(';')).join('\r\n');
