// Отдельный процесс с низким приоритетом: пока читается титул, посетители сайта этого не замечают. Запускает его ocr.js.
import os from 'node:os'; import { read } from './ppocr.js';
try { os.setPriority(10); } catch {}
process.on('message', async ({ id, buf }) => { try { process.send({ id, lines: await read(Buffer.from(buf)) }); } catch (e) { process.send({ id, error: e.message }); } });
process.on('disconnect', () => process.exit(0));
