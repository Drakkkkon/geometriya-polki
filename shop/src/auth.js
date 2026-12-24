import crypto from 'node:crypto';
import { promisify } from 'node:util';
import { get, run, now } from './db.js';
import { token, sha256, UserError } from './util.js';
import { cfg } from './config.js';
import { limit } from './http.js';
const scrypt = promisify(crypto.scrypt), OPT = { N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };
const hash = async (p, salt) => (await scrypt(p.normalize('NFKC'), salt, 32, OPT)).toString('base64url');
export async function setPassword(login, pass) {
  if (pass.length < 10) throw new UserError('Пароль: не короче 10 знаков'); const salt = token(12), h = salt + ':' + await hash(pass, salt);
  run('INSERT INTO admins(login,pass,created_at) VALUES(?,?,?) ON CONFLICT(login) DO UPDATE SET pass=excluded.pass', login, h, now()); run('DELETE FROM sessions WHERE admin_id=(SELECT id FROM admins WHERE login=?)', login);
}
const LIFE = 12 * 3600e3, NAME = cfg.https ? '__Host-gp_a' : 'gp_a';
export async function login(c, name, pass) {
  limit('login-ip', c.ip, 10, 900); limit('login', String(name).slice(0, 60), 20, 900);
  const a = get('SELECT * FROM admins WHERE login=?', String(name)), [salt, h] = (a?.pass || 'x:x').split(':'), ok = crypto.timingSafeEqual(Buffer.from(sha256(await hash(String(pass).slice(0, 200), salt))), Buffer.from(sha256(h)));
  if (!a || !ok) throw new UserError('Неверный логин или пароль', 401);
  const t = token(32); run('INSERT INTO sessions VALUES(?,?,?,?)', sha256(t), a.id, now(), now()); run('DELETE FROM sessions WHERE seen_at<?', now() - LIFE); c.setCookie(NAME, t, { strict: true, age: 43200 }); return a;
}
export function session(c) {
  const t = c.cookies[NAME]; if (!t) return null; const s = get('SELECT s.*, a.login FROM sessions s JOIN admins a ON a.id=s.admin_id WHERE hash=?', sha256(t)); if (!s || s.seen_at < now() - LIFE || s.created_at < now() - 14 * 86400e3) return null;
  if (s.seen_at < now() - 60e3) run('UPDATE sessions SET seen_at=? WHERE hash=?', now(), s.hash); return s;
}
export function logout(c) { const t = c.cookies[NAME]; if (t) run('DELETE FROM sessions WHERE hash=?', sha256(t)); c.setCookie(NAME, '', { strict: true, age: 0 }); }
