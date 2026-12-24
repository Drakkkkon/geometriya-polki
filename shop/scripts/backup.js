process.removeAllListeners('warning');
const { backup, missingOriginals, mirror } = await import('../src/backup.js'), { cfg } = await import('../src/config.js');
const to = process.argv[2] || cfg.mirror, r = backup('manual'), m = missingOriginals(); console.log(`Копия проверена: ${r.file}. Книг ${r.books}, снимков ${r.photos}, заказов ${r.orders}.` + (m.length ? ` Внимание: нет оригиналов ${m.length} снимков.` : ''));
if (to) { const x = await mirror(to); console.log(`Вторая копия: ${to}. Новых снимков ${x.copied}, уже были ${x.had}.` + (x.lost.length ? ` Нет на диске: ${x.lost.length}.` : '') + (x.broken.length ? ` Повреждены: ${x.broken.join(', ')}.` : '')); } process.exit(0);
