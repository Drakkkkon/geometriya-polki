import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

// .env читается без библиотек; значения из окружения важнее файла.
const envFile = path.join(ROOT, '.env');
if (fs.existsSync(envFile) && !process.env.NO_ENV_FILE) process.loadEnvFile(envFile);
const e = process.env;

export const VERSION = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version;
export const cfg = {
  port: +(e.PORT || 8080),
  host: e.HOST || '127.0.0.1',
  base: (e.BASE_URL || `http://localhost:${e.PORT || 8080}`).replace(/\/+$/, ''),
  live: e.SHOP_MODE === 'live',
  data: path.resolve(ROOT, e.DATA_DIR || './data'),
  trustProxy: e.TRUST_PROXY === '1',
  freedom: { id: e.FREEDOMPAY_MERCHANT_ID || '', key: e.FREEDOMPAY_SECRET_KEY || '' },
  smtp: { host: e.SMTP_HOST || '', port: +(e.SMTP_PORT || 465), user: e.SMTP_USER || '', pass: e.SMTP_PASS || '', from: e.MAIL_FROM || '' },
  tg: { token: e.TELEGRAM_BOT_TOKEN || '', chat: e.TELEGRAM_CHAT_ID || '' },
  gate: e.SITE_PASSWORD || '', // пароль закрытой проверочной версии
  photopost: e.PHOTOPOST_DIR || '', // папка, куда «Фотопочта» складывает снимки
  quiet: +(e.PHOTOPOST_QUIET || 180), // сколько секунд папка должна молчать, чтобы книга считалась снятой
  mirror: e.BACKUP_MIRROR || '', // вторая папка для копий: другой диск или сетевая папка
  limitScale: +(e.RATE_LIMIT_SCALE || 1)
};
if (cfg.live && cfg.gate) cfg.gate = '';
cfg.https = cfg.base.startsWith('https://');
if (cfg.live && !cfg.https) throw new Error('SHOP_MODE=live требует BASE_URL с https://');
for (const d of ['', 'media', 'originals', 'backups', 'inbox']) fs.mkdirSync(path.join(cfg.data, d), { recursive: true });
