/* Чтение текста моделями PaddleOCR (PP-OCRv6) прямо в Node, без Python и без интернета. Нужны пакет onnxruntime-node и три файла в папке моделей:
   det.onnx (находит строки), rec.onnx и rec.txt (читает кириллицу, казахские буквы и латиницу). Кладёт их `npm run ocr:models`. Нет файлов: работает прежний Tesseract.
   Находка проверки 2.1: этой модели тесно. Если дать ей строку как есть, она теряет буквы; растянутая вдвое строка читается почти без ошибок (STRETCH). */
import fs from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';
import { cfg, ROOT } from './config.js';

const FILES = ['det.onnx', 'rec.onnx', 'rec.txt'], full = d => FILES.every(f => fs.existsSync(path.join(d, f)));
const DIR = process.env.OCR_MODELS || [path.join(cfg.data, 'models'), path.join(ROOT, '../models')].find(full) || path.join(cfg.data, 'models'), STRETCH = 2, H = 48;
export const ready = () => full(DIR);
let eng; async function engine() {
  return eng ||= (async () => {
    const m = await import('onnxruntime-node'), ort = m.default ?? m, o = { graphOptimizationLevel: 'all', logSeverityLevel: 3, enableCpuMemArena: false, enableMemPattern: false, intraOpNumThreads: Math.max(Math.min(2, (await import('node:os')).availableParallelism()), Math.min(6, (await import('node:os')).availableParallelism() - 1)) };
    const open = async f => { const p = path.join(DIR, f); if (process.platform === 'win32' && process.env.OCR_GPU === '1') try { return await ort.InferenceSession.create(p, { ...o, executionProviders: ['dml', 'cpu'] }); } catch {} return ort.InferenceSession.create(p, o); };
    return { ort, det: await open('det.onnx'), rec: await open('rec.onnx'), dict: ['', ...fs.readFileSync(path.join(DIR, 'rec.txt'), 'utf8').replace(/\n$/, '').split('\n'), ' '] };
  })().catch(e => { eng = null; throw e; });
}
const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
function hull(p) { p.sort((a, b) => a[0] - b[0] || a[1] - b[1]); const h = []; for (const s of [p, [...p].reverse()]) { const k = h.length; for (const q of s) { while (h.length >= k + 2 && cross(h.at(-2), h.at(-1), q) <= 0) h.pop(); h.push(q); } h.pop(); } return h; }
/** Наименьший повёрнутый прямоугольник вокруг точек. */
function minRect(pts) {
  const h = hull(pts); if (h.length < 3) return null; let best = null;
  for (let i = 0; i < h.length; i++) { const a = h[i], b = h[(i + 1) % h.length], l = Math.hypot(b[0] - a[0], b[1] - a[1]); if (!l) continue; const ux = (b[0] - a[0]) / l, uy = (b[1] - a[1]) / l; let x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9; for (const p of h) { const x = p[0] * ux + p[1] * uy, y = -p[0] * uy + p[1] * ux; x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); } const s = (x1 - x0) * (y1 - y0); if (!best || s < best.s) best = { s, ux, uy, x0, x1, y0, y1 }; }
  let { ux, uy, x0, x1, y0, y1 } = best, w = x1 - x0, hh = y1 - y0, cx = (x0 + x1) / 2 * ux - (y0 + y1) / 2 * uy, cy = (x0 + x1) / 2 * uy + (y0 + y1) / 2 * ux, an = Math.atan2(uy, ux); while (an > Math.PI / 4) { an -= Math.PI / 2; [w, hh] = [hh, w]; } while (an <= -Math.PI / 4) { an += Math.PI / 2; [w, hh] = [hh, w]; } return { cx, cy, w, h: hh, an };
}
async function detect(E, img, W0, H0) {
  const k = Math.max(1, 736 / Math.min(W0, H0)), k2 = Math.min(k, 2200 / Math.max(W0, H0)), W = Math.max(32, Math.round(W0 * k2 / 32) * 32), Hh = Math.max(32, Math.round(H0 * k2 / 32) * 32), d = await img.clone().resize(W, Hh, { fit: 'fill' }).raw().toBuffer(), n = W * Hh, x = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) for (let c = 0; c < 3; c++) x[c * n + i] = d[i * 3 + 2 - c] / 127.5 - 1; // модель ждёт BGR
  const r = await E.det.run({ [E.det.inputNames[0]]: new E.ort.Tensor('float32', x, [1, 3, Hh, W]) }), p = r[E.det.outputNames[0]].data, on = new Uint8Array(n), seen = new Uint8Array(n), st = new Int32Array(n), out = [];
  for (let y = 0; y < Hh; y++) for (let q = 0; q < W; q++) if (p[y * W + q] > .3) { on[y * W + q] = 1; if (q + 1 < W) on[y * W + q + 1] = 1; if (y + 1 < Hh) { on[(y + 1) * W + q] = 1; if (q + 1 < W) on[(y + 1) * W + q + 1] = 1; } }
  for (let s = 0; s < n; s++) { if (!on[s] || seen[s]) continue; let top = 0, sum = 0, cnt = 0; const L = new Map(); st[top++] = s; seen[s] = 1;
    while (top) { const i = st[--top], xx = i % W, yy = (i / W) | 0; sum += p[i]; cnt++; const e = L.get(yy); if (!e) L.set(yy, [xx, xx]); else { if (xx < e[0]) e[0] = xx; if (xx > e[1]) e[1] = xx; } for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) { const X = xx + dx, Y = yy + dy; if (X < 0 || Y < 0 || X >= W || Y >= Hh) continue; const j = Y * W + X; if (on[j] && !seen[j]) { seen[j] = 1; st[top++] = j; } } }
    if (cnt < 12 || sum / cnt < .42) continue; const m = minRect([...L].flatMap(([y, [a, b]]) => [[a, y], [b + 1, y], [a, y + 1], [b + 1, y + 1]])); if (!m || Math.min(m.w, m.h) < 3) continue; const g = m.w * m.h * 1.6 / (2 * (m.w + m.h)); out.push({ cx: m.cx * W0 / W, cy: m.cy * H0 / Hh, w: (m.w + 2 * g) * W0 / W, h: (m.h + 2 * g) * H0 / Hh, an: m.an }); }
  return out.slice(0, 400);
}
/** Вырезает строку, выпрямляет и сразу растягивает до нужной ширины. */
function strip(px, W0, H0, b) {
  const tall = b.h > b.w * 1.7, w = tall ? b.h : b.w, h = tall ? b.w : b.h, an = tall ? b.an - Math.PI / 2 : b.an, W = Math.max(16, Math.min(3200, Math.round(w * H / h * STRETCH))), o = new Float32Array(3 * H * W), c = Math.cos(an), s = Math.sin(an);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const u = ((x + .5) / W - .5) * w, v = ((y + .5) / H - .5) * h; let X = b.cx + u * c - v * s - .5, Y = b.cy + u * s + v * c - .5; X = Math.max(0, Math.min(W0 - 1.001, X)); Y = Math.max(0, Math.min(H0 - 1.001, Y)); const x0 = X | 0, y0 = Y | 0, fx = X - x0, fy = Y - y0, i = (y0 * W0 + x0) * 3; for (let k = 0; k < 3; k++) { const j = i + 2 - k, t = (px[j] * (1 - fx) + px[j + 3] * fx) * (1 - fy) + (px[j + W0 * 3] * (1 - fx) + px[j + W0 * 3 + 3] * fx) * fy; o[k * H * W + y * W + x] = t / 127.5 - 1; } }
  return { W, o };
}
/** Читает снимок. Возвращает строки того же вида, что и Tesseract: {t, x, y, w, h, conf}. */
export async function read(buf) {
  const E = await engine(), meta = await sharp(buf).metadata(), turned = (meta.orientation || 1) >= 5, w0 = turned ? meta.height : meta.width, side = Math.max(1024, Math.min(2000, w0)), { data: px, info } = await sharp(buf).rotate().resize({ width: side }).toColourspace('srgb').removeAlpha().raw().toBuffer({ resolveWithObject: true }), W0 = info.width, H0 = info.height;
  const boxes = await detect(E, sharp(px, { raw: { width: W0, height: H0, channels: 3 } }), W0, H0), S = boxes.map(b => strip(px, W0, H0, b)), idx = S.map((_, i) => i).sort((a, b) => S[a].W - S[b].W), out = [];
  for (let q = 0, cut; q < idx.length; q = cut) {
    // Длинные строки идут меньшими пачками: память не растёт выше полугигабайта.
    cut = q + 1; while (cut < idx.length && cut - q < 6 && S[idx[cut]].W * (cut - q + 1) <= 6000) cut++;
    const part = idx.slice(q, cut), W = Math.max(...part.map(i => S[i].W)), x = new Float32Array(part.length * 3 * H * W); part.forEach((i, n) => { for (let c = 0; c < 3; c++) for (let y = 0; y < H; y++) x.set(S[i].o.subarray((c * H + y) * S[i].W, (c * H + y + 1) * S[i].W), ((n * 3 + c) * H + y) * W); });
    const r = (await E.rec.run({ [E.rec.inputNames[0]]: new E.ort.Tensor('float32', x, [part.length, 3, H, W]) }))[E.rec.outputNames[0]], [, T, C] = r.dims;
    part.forEach((i, n) => { let t = '', last = 0, sum = 0, k = 0; for (let j = 0; j < T; j++) { let m = 0, v = -1; const o = (n * T + j) * C; for (let c = 0; c < C; c++) if (r.data[o + c] > v) { v = r.data[o + c]; m = c; } if (m && m !== last) { t += E.dict[m] ?? ''; sum += v; k++; } last = m; } const conf = k ? sum / k : 0; if (t.trim() && conf > .4) { const b = boxes[i], cw = Math.abs(Math.cos(b.an)), sw = Math.abs(Math.sin(b.an)), bw = b.w * cw + b.h * sw, bh = b.h * cw + b.w * sw; out.push({ t: t.trim(), x: Math.round(b.cx - bw / 2), y: Math.round(b.cy - bh / 2), w: Math.round(bw), h: Math.round(Math.min(b.w, b.h) + (bh - b.h) * .1), conf: Math.round(conf * 100) }); } });
  }
  return out.sort((a, b) => a.y - b.y);
}
export async function close() { if (eng) { const e = await eng; await e.det.release(); await e.rec.release(); eng = null; } }
