process.removeAllListeners('warning');
const { backup, missingOriginals } = await import('../src/backup.js');
const r = backup('manual'), m = missingOriginals(); console.log(`Копия проверена: ${r.file}. Книг ${r.books}, снимков ${r.photos}, заказов ${r.orders}.` + (m.length ? ` Внимание: нет оригиналов ${m.length} снимков.` : '')); process.exit(0);
