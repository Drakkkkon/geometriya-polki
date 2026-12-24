// Первый запуск: создаёт базу, вход в админку и, если каталог пуст, загружает 101 книгу из «Геометрии Полки» 1.17.
import fs from 'node:fs';
import path from 'node:path';
process.removeAllListeners('warning');
const { cfg, ROOT } = await import('../src/config.js');
const { migrate, get } = await import('../src/db.js'); migrate();
const { setPassword } = await import('../src/auth.js');
if (!get('SELECT 1 FROM admins') || process.argv.includes('--new-password')) {
  const { token } = await import('../src/util.js'); const pass = process.env.ADMIN_PASSWORD || token(12); await setPassword('admin', pass);
  if (!process.env.ADMIN_PASSWORD) { const f = path.join(cfg.data, 'ВХОД В АДМИНКУ.txt'); fs.writeFileSync(f, `Адрес: ${cfg.base}/admin\r\nЛогин: admin\r\nПароль: ${pass}\r\n\r\nСмените пароль в Настройках и удалите этот файл.\r\n`, { mode: 0o600 }); console.log('Логин и пароль записаны в файл:', f); }
}
const { setting } = await import('../src/db.js');
if (!setting('seeded') && !process.argv.includes('--empty') && (!get('SELECT 1 FROM books') || get('SELECT 1 FROM settings WHERE key=?', 'stock_source'))) { const { seed } = await import('./seed.js'); await seed(console.log); }
console.log('Готово. Запуск магазина: npm start'); process.exit(0);
