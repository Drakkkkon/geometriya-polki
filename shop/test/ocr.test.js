// Сломанные файлы моделей не должны останавливать приём книг: чтение падает в соседнем процессе, магазин переходит на Tesseract.
import test from 'node:test'; import assert from 'node:assert/strict'; import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import sharp from 'sharp';
const d = fs.mkdtempSync(path.join(os.tmpdir(), 'gp-ocr-')); for (const f of ['det.onnx', 'rec.onnx', 'rec.txt']) fs.writeFileSync(path.join(d, f), 'не модель'); process.env.OCR_MODELS = d; process.env.NO_ENV_FILE = '1'; process.env.DATA_DIR = d;
const { describeBook, closeOcr } = await import('../src/ocr.js');
test('битая модель: читает Tesseract, год и ISBN на месте', async () => {
  const buf = await sharp(Buffer.from('<svg width="1200" height="700"><rect width="100%" height="100%" fill="#fff"/><g font-family="DejaVu Sans, Arial" font-size="52"><text x="80" y="140">Издательство Наука</text><text x="80" y="260">Москва 1981</text><text x="80" y="420">ISBN 978-5-265-00002-6</text></g></svg>')).png().toBuffer();
  const g = await describeBook([{ kind: 'title', buf: () => buf }]); assert.equal(g.engine, 'Tesseract'); assert.equal(g.isbn, '9785265000026'); assert.equal(g.year, 1981); await closeOcr();
});
