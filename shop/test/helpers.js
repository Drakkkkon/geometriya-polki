import { spawn } from 'node:child_process';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import net from 'node:net';
import { fileURLToPath } from 'node:url';
export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const freePort = () => new Promise(r => { const s = net.createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => r(p)); }); });
export async function boot(extra = {}, dir) {
  const port = await freePort(); dir ||= fs.mkdtempSync(path.join(os.tmpdir(), 'gp-test-')); const env = { ...process.env, NO_ENV_FILE: '1', DATA_DIR: dir, PORT: String(port), HOST: '127.0.0.1', BASE_URL: `http://localhost:${port}`, ADMIN_PASSWORD: 'parol-dlya-testa', RATE_LIMIT_SCALE: '1000', SHOP_MODE: 'test', FREEDOMPAY_MERCHANT_ID: '', FREEDOMPAY_SECRET_KEY: '', SMTP_HOST: '', TELEGRAM_BOT_TOKEN: '', ...extra };
  if (!fs.existsSync(path.join(dir, 'shop.db'))) await sh(['scripts/setup.js', '--empty'], env);
  const start = async () => { const p = spawn(process.execPath, ['server.js'], { cwd: ROOT, env }); let out = ''; p.stdout.on('data', d => out += d); p.stderr.on('data', d => out += d); for (let i = 0; i < 100; i++) { try { if ((await fetch(`http://127.0.0.1:${port}/health`)).ok) break; } catch {} if (p.exitCode != null) throw new Error('Сервер не запустился:\n' + out); await new Promise(r => setTimeout(r, 100)); } return { p, log: () => out }; };
  let past = '', s = await start(); const stop = () => new Promise(r => { s.p.once('exit', r); s.p.kill(); });
  return { base: `http://localhost:${port}`, port, dir, env, log: () => past + s.log(), stop, get pid() { return s.p.pid; }, async restart() { past += s.log(); s = await start(); } };
}
export const sh = (args, env) => new Promise((ok, no) => { const p = spawn(process.execPath, args, { cwd: ROOT, env }); let o = ''; p.stdout.on('data', d => o += d); p.stderr.on('data', d => o += d); p.on('exit', c => c ? no(new Error(o)) : ok(o)); });
/** Посетитель со своими куками, как браузер. */
export class Client {
  constructor(base) { this.base = base; this.jar = new Map(); }
  async req(url, o = {}) { const r = await fetch(this.base + url, { redirect: 'manual', ...o, headers: { cookie: [...this.jar].map(([k, v]) => k + '=' + v).join('; '), ...o.headers } }); for (const c of r.headers.getSetCookie()) { const [kv] = c.split(';'), i = kv.indexOf('='); this.jar.set(kv.slice(0, i), kv.slice(i + 1)); } r.t = await r.text(); this.last = r; return r; }
  get(u, h) { return this.req(u, { headers: h }); }
  key(t = this.last.t) { return (/name="_csrf" value="([^"]+)"/.exec(t) || /data-csrf="([^"]+)"/.exec(t))?.[1]; }
  post(u, d, h = {}) { return this.req(u, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', ...h }, body: new URLSearchParams(d) }); }
  json(u, d, h = {}) { return this.req(u, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json', ...h }, body: JSON.stringify(d) }); }
}
