import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import { cfg, ROOT } from './config.js';
import { setting, setSetting } from './db.js';
import { token, same, sha256, UserError, locale } from './util.js';

const routes = [];
/** route('GET', '/book/:slug', handler). Часть :имя не содержит косой черты. */
export function route(method, pattern, fn, opt = {}) {
  const keys = []; const re = new RegExp('^' + pattern.replace(/[.+]/g, '\\$&').replace(/:(\w+)/g, (_, k) => { keys.push(k); return '([^/]+)'; }) + '$');
  routes.push({ method, re, keys, fn, opt });
}

let secret;
const key = () => secret ||= setting('secret') || (setSetting('secret', token(32)), setting('secret'));
export const csrfFor = id => crypto.createHmac('sha256', key()).update('csrf:' + id).digest('base64url').slice(0, 32);

// ---------- ограничение частоты ----------
const buckets = new Map();
export function limit(name, who, max, seconds) {
  const k = name + '|' + who, t = Date.now(); let b = buckets.get(k);
  if (!b || b.until < t) buckets.set(k, b = { n: 0, until: t + seconds * 1000 });
  if (++b.n > max * cfg.limitScale) { const e = new UserError('Слишком много попыток. Подождите немного и повторите.', 429); e.retry = Math.ceil((b.until - t) / 1000); throw e; }
}
setInterval(() => { const t = Date.now(); for (const [k, b] of buckets) if (b.until < t) buckets.delete(k); }, 60e3).unref();

// ---------- статика ----------
const TYPES = { '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.woff2': 'font/woff2', '.webp': 'image/webp', '.jpg': 'image/jpeg', '.png': 'image/png', '.svg': 'image/svg+xml', '.txt': 'text/plain; charset=utf-8' };
const files = new Map();
export function asset(p) { return '/assets/' + p + '?v=' + loadAsset(p).tag; }
function loadAsset(p) {
  let f = files.get(p); if (f && cfg.live) return f;
  const full = path.join(ROOT, 'public', p); const m = fs.statSync(full).mtimeMs; if (f && f.m === m) return f;
  const body = fs.readFileSync(full); f = { m, body, tag: sha256(body).slice(0, 10), type: TYPES[path.extname(p)] || 'application/octet-stream' };
  if (/css|javascript|svg/.test(f.type)) { f.br = zlib.brotliCompressSync(body); f.gz = zlib.gzipSync(body); }
  files.set(p, f); return f;
}

const CSP = ["default-src 'none'", "script-src 'self'", "style-src 'self'", "style-src-attr 'unsafe-inline'", "img-src 'self' data: blob:", "font-src 'self'", "connect-src 'self'",
  "form-action 'self' https://*.freedompay.kz", "frame-ancestors 'none'", "base-uri 'none'", "manifest-src 'self'"].join('; ');

export class Ctx {
  constructor(req, res) {
    this.req = req; this.res = res; this.headers = {}; this.cookiesOut = [];
    this.url = new URL(req.url, 'http://x'); this.q = this.url.searchParams; this.path = this.url.pathname;
    this.cookies = Object.fromEntries((req.headers.cookie || '').split(/; */).filter(Boolean).map(c => { const i = c.indexOf('='); return [c.slice(0, i), c.slice(i + 1)]; }));
    const fwd = cfg.trustProxy && req.headers['x-forwarded-for'];
    this.ip = fwd ? String(fwd).split(',').pop().trim() : req.socket.remoteAddress || '?';
  }
  setCookie(n, v, { age, strict } = {}) {
    this.cookiesOut.push(`${n}=${v}; Path=/; HttpOnly; SameSite=${strict ? 'Strict' : 'Lax'}${cfg.https ? '; Secure' : ''}${age != null ? '; Max-Age=' + age : ''}`);
  }
  /** Случайный номер посетителя: корзина, избранное, свои заказы. В базе хранится только его хеш. */
  get visitor() { return this._v ||= sha256('v:' + this.visitorRaw).slice(0, 32); }
  get visitorRaw() {
    if (this._vr) return this._vr; const c = this.cookies.gp_v;
    if (c && /^[\w-]{32}$/.test(c)) return this._vr = c;
    this._vr = token(24); this.setCookie('gp_v', this._vr, { age: 180 * 86400 }); return this._vr;
  }
  get csrf() { return csrfFor(this.visitorRaw); }
  async body(max = 200e3) {
    const chunks = []; let n = 0;
    for await (const c of this.req) { n += c.length; if (n > max) { this.closeAfter = true; throw new UserError('Слишком большой запрос', 413); } chunks.push(c); }
    return Buffer.concat(chunks);
  }
  async form() {
    if (this._f) return this._f; const t = String(this.req.headers['content-type'] || ''); const b = (await this.body(t.includes('json') ? 5e6 : 1e6)).toString('utf8');
    if (t.includes('json')) { let j; try { j = JSON.parse(b || '{}'); } catch { throw new UserError('Неверный JSON'); } if (!j || typeof j !== 'object' || Array.isArray(j)) throw new UserError('Неверный JSON'); return this._f = j; }
    const p = new URLSearchParams(b), o = Object.create(null); for (const [k, v] of p) { if (k.endsWith('[]')) (o[k] ||= []).push(v); else o[k] = v; } return this._f = o;
  }
  get wantsJson() { return String(this.req.headers.accept || '').includes('application/json'); }
  send(body, { status = 200, type = 'text/html; charset=utf-8', headers = {} } = {}) {
    if (this.sent) return; this.sent = true;
    let buf = Buffer.isBuffer(body) ? body : Buffer.from(String(body));
    const h = { 'Content-Type': type, 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'strict-origin-when-cross-origin', 'Cross-Origin-Opener-Policy': 'same-origin',
      'Permissions-Policy': 'camera=(), microphone=(), geolocation=()', 'Cache-Control': 'private, no-cache', ...(cfg.live ? {} : { 'X-Robots-Tag': 'noindex, nofollow' }), ...this.headers, ...headers };
    if (type.startsWith('text/html')) { h['Content-Security-Policy'] = CSP; h['X-Frame-Options'] = 'DENY'; }
    if (cfg.https) h['Strict-Transport-Security'] = 'max-age=31536000';
    if (this.cookiesOut.length) h['Set-Cookie'] = this.cookiesOut;
    if (!h['Content-Encoding'] && buf.length > 900 && /text|json|xml|javascript/.test(type)) {
      const ae = String(this.req.headers['accept-encoding'] || ''); h.Vary = 'Accept-Encoding';
      if (/\bbr\b/.test(ae)) { buf = zlib.brotliCompressSync(buf, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 4 } }); h['Content-Encoding'] = 'br'; }
      else if (/\bgzip\b/.test(ae)) { buf = zlib.gzipSync(buf, { level: 5 }); h['Content-Encoding'] = 'gzip'; }
    }
    h['Content-Length'] = buf.length; if (this.closeAfter) h.Connection = 'close';
    this.res.writeHead(status, h); this.res.end(this.req.method === 'HEAD' ? undefined : buf);
  }
  json(o, status = 200) { this.send(JSON.stringify(o), { status, type: 'application/json; charset=utf-8' }); }
  redirect(to, status = 303) { this.send('', { status, headers: { Location: to } }); }
}

/** Формы принимаются только со своего сайта и с верным ключом. */
export async function checkCsrf(c, expected) {
  const site = c.req.headers['sec-fetch-site'], origin = c.req.headers.origin;
  if (site && site !== 'same-origin' && site !== 'none') throw new UserError('Запрос пришёл с другого сайта', 403);
  if (origin && origin !== 'null' && (!URL.canParse(origin) || new URL(origin).host !== c.req.headers.host)) throw new UserError('Запрос пришёл с другого сайта', 403);
  const t = c.req.headers['x-csrf'] || (await c.form())._csrf;
  if (!t || !same(t, expected)) throw new UserError('Страница устарела. Обновите её и повторите.', 403);
}

function serveFile(c, file, type, cache, enc) {
  fs.stat(file, (err, s) => {
    if (err || !s.isFile()) return c.send('Не найдено', { status: 404, type: 'text/plain; charset=utf-8' });
    const tag = `"${s.size.toString(36)}-${Math.round(s.mtimeMs).toString(36)}"`;
    const h = { 'Content-Type': type, 'Cache-Control': cache, ETag: tag, 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "default-src 'none'", 'Cross-Origin-Resource-Policy': 'same-origin', ...(cfg.live ? {} : { 'X-Robots-Tag': 'noindex, nofollow' }) };
    if (c.req.headers['if-none-match'] === tag) { c.res.writeHead(304, h); return c.res.end(); }
    h['Content-Length'] = s.size; c.res.writeHead(200, h); if (c.req.method === 'HEAD') return c.res.end();
    fs.createReadStream(file).on('error', () => c.res.destroy()).pipe(c.res);
  });
}

/** Закрытая проверочная версия: пока не введён общий пароль показа, сайт не виден. Банк, приём фотографий и проверка живости проходят по своим ключам. */
function gateOk(c) {
  const h = String(c.req.headers.authorization || ''), p = h.startsWith('Basic ') ? Buffer.from(h.slice(6), 'base64').toString('utf8').replace(/^[^:]*:/, '') : ''; if (p && same(sha256(p), sha256(cfg.gate))) return true;
  if (p) { try { limit('gate', c.ip, 30, 900); } catch { c.send('Слишком много попыток', { status: 429, type: 'text/plain; charset=utf-8' }); return false; } }
  c.send('Закрытая проверочная версия', { status: 401, type: 'text/plain; charset=utf-8', headers: { 'WWW-Authenticate': 'Basic realm="Geometriya Polki test", charset="UTF-8"' } }); return false;
}

export function createServer({ before, onError }) {
  const srv = http.createServer(async (req, res) => {
    let c;
    try {
      c = new Ctx(req, res); const method = req.method === 'HEAD' ? 'GET' : req.method;
      let p; try { p = decodeURIComponent(c.path); } catch { throw new UserError('Неверный адрес', 400); }
      if (p.includes('\0') || p.includes('..')) throw new UserError('Неверный адрес', 400);
      if (method === 'GET' && p.startsWith('/assets/')) {
        const rel = p.slice(8); if (!/^[\w./-]+$/.test(rel) || !fs.existsSync(path.join(ROOT, 'public', rel)) || fs.statSync(path.join(ROOT, 'public', rel)).isDirectory()) return c.send('Не найдено', { status: 404, type: 'text/plain; charset=utf-8' });
        const f = loadAsset(rel), ae = String(req.headers['accept-encoding'] || ''), e = f.br && /\bbr\b/.test(ae) ? 'br' : f.gz && /\bgzip\b/.test(ae) ? 'gz' : '';
        return c.send(e ? f[e] : f.body, { type: f.type, headers: { 'Cache-Control': c.q.has('v') || f.type === 'font/woff2' ? 'public, max-age=31536000, immutable' : 'public, max-age=3600', ...(e ? { 'Content-Encoding': e === 'gz' ? 'gzip' : 'br', Vary: 'Accept-Encoding' } : {}) } });
      }
      const media = method === 'GET' && /^\/media\/([a-z0-9]{2})\/([a-z0-9]{20}-\d+\.(webp|jpg))$/.exec(p);
      if (media && cfg.gate && !gateOk(c)) return; if (media) return serveFile(c, path.join(cfg.data, 'media', media[1], media[2]), TYPES['.' + media[3]], 'public, max-age=31536000, immutable');
      if (cfg.gate && !p.startsWith('/pay/freedom/') && p !== '/health' && !p.startsWith('/api/import/') && !gateOk(c)) return;
      await before?.(c, p); if (c.sent) return;
      let allowed = false;
      for (const r of routes) {
        const m = r.re.exec(c.route ?? p); if (!m) continue; allowed = true; if (r.method !== method) continue;
        c.p = Object.fromEntries(r.keys.map((k, i) => [k, m[i + 1]])); c.opt = r.opt;
        if (method !== 'GET' && !r.opt.noCsrf && !r.opt.admin) await checkCsrf(c, c.csrf);
        if (r.opt.guard) { await r.opt.guard(c); if (c.sent) return; }
        await locale.run(c.lang || 'ru', () => r.fn(c)); if (!c.sent && !res.writableEnded) throw new Error('Обработчик не ответил: ' + r.re); return;
      }
      throw new UserError(allowed ? 'Так сделать нельзя' : 'Страница не найдена', allowed ? 405 : 404);
    } catch (e) {
      if (!res.headersSent) { try { locale.run(c?.lang || 'ru', () => onError(c ?? new Ctx(Object.assign(req, { url: '/' }), res), e)); } catch (e2) { console.error(e2); res.writeHead(500).end(); } } else res.destroy();
    }
  });
  srv.requestTimeout = 120e3; srv.headersTimeout = 20e3; srv.keepAliveTimeout = 10e3; srv.maxHeadersCount = 60;
  return srv;
}
