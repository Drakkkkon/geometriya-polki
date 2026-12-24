// npm run import -- "C:\Users\...\Pictures\Фотопочта" [--no-ocr]
process.removeAllListeners('warning');
const dir = process.argv[2]; if (!dir) { console.log('Укажите папку, внутри которой у каждой книги своя папка со снимками.'); process.exit(1); }
const { migrate } = await import('../src/db.js'); migrate(); const { importTree } = await import('../src/importer.js'), { closeOcr } = await import('../src/ocr.js'); const t = Date.now();
const r = await importTree(dir, { useOcr: !process.argv.includes('--no-ocr'), log: console.log }); await closeOcr(); console.log(`Готово за ${Math.round((Date.now() - t) / 1000)} с: книг ${r.books}, новых снимков ${r.photos}, уже были ${r.dups}, ошибок ${r.errors.length}`); r.errors.forEach(e => console.log('  ' + e)); process.exit(r.errors.length ? 2 : 0);
