"""Рисует дерево и плетение для шкафов: python3 tools/wood.py. Нужны numpy, opencv, Pillow. Готовые файлы лежат в public/img, запускать не обязательно.
Орех строится как в природе: доска режет годовые кольца, поверх идут волокна, поры и сердцевинные лучи. Плетение: шесть направлений ротанга с настоящим «над и под»."""
import numpy as np, cv2, sys, os
from PIL import Image
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'public', 'img'); rng = np.random.default_rng(7)
def noise(h, w, cy, cx, tile=True):  # гладкий шум, по ширине замкнут
    g = rng.random((max(2, cy), max(2, cx))).astype(np.float32); g = np.concatenate([g, g[:, :3]], 1) if tile else g
    big = cv2.resize(g, (int(w * g.shape[1] / max(2, cx)), h), interpolation=cv2.INTER_CUBIC); return big[:, w // max(2, cx):w // max(2, cx) + w] if tile else big[:, :w]
def fbm(h, w, cy, cx, o=4):
    s = np.zeros((h, w), np.float32); a = 1; t = 0
    for i in range(o): s += a * noise(h, w, cy << i, cx << i); t += a; a *= .5
    return s / t
def walnut(h, w, boards=1, seed=7):
    global rng; rng = np.random.default_rng(seed); out = np.zeros((h, w, 3), np.float32); bh = h // boards
    for b in range(boards):
        y = np.linspace(-1, 1, bh, dtype=np.float32)[:, None]; x = np.linspace(0, 1, w, endpoint=False, dtype=np.float32)[None]
        c = rng.uniform(-.55, .55); bend = (fbm(bh, w, 2, 3, 3) - .5); depth = .34 + .30 * np.cos(2 * np.pi * (x + rng.random())) + .55 * bend  # сердцевина то ближе, то дальше: получаются «горки»
        r = np.sqrt((y - c + .22 * (fbm(bh, w, 2, 4, 2) - .5)) ** 2 + depth ** 2) * rng.uniform(9, 12) + .5 * (fbm(bh, w, 6, 8, 3) - .5)
        f = r - np.floor(r); ring = np.where(f < .82, (f / .82) ** 2.2, 1 - (f - .82) / .18); ring *= .55 + .45 * noise(1, 1, 2, 2, False)[0, 0] + .25 * np.sin(np.floor(r) * 2.4)
        fib = .5 * noise(bh, w, bh // 2, 14) + .3 * noise(bh, w, bh, 34) + .2 * noise(bh, w, bh // 5, 9); cloud = fbm(bh, w, 3, 5, 3)
        v = .50 + .30 * (cloud - .5) * 2 - .36 * ring + .30 * (fib - .5) * 2
        pores = np.zeros((bh, w), np.float32); n = int(bh * w / 420)  # поры: короткие тёмные штрихи вдоль волокон
        for px, py, l, d in zip(rng.integers(0, w, n), rng.integers(0, bh, n), rng.integers(6, 34, n), rng.uniform(.3, 1, n)):
            q = np.arange(px, px + l) % w; pores[py, q] = np.maximum(pores[py, q], d)
        pores = cv2.GaussianBlur(pores, (0, 0), .55); v -= .30 * pores * (.5 + .5 * (1 - ring)); ray = noise(bh, w, bh // 7, 220); v += .035 * (ray - .5)
        v = np.clip(v, 0, 1)[..., None]; dark, mid, lite = np.float32([46, 27, 15]), np.float32([112, 70, 40]), np.float32([176, 122, 76])
        col = np.where(v < .5, dark + (mid - dark) * v * 2, mid + (lite - mid) * (v * 2 - 1)); red = (fbm(bh, w, 2, 3, 2) - .5)[..., None]; col *= 1 + red * np.float32([.22, .02, -.20])
        out[b * bh:(b + 1) * bh] = col
    return np.clip(out, 0, 255)
def cane(n=768, cells=6):  # классическое плетение: пары горизонтальных и вертикальных прутьев и по одному в двух диагоналях
    S = 2; N = n * S; yy, xx = np.mgrid[0:N, 0:N].astype(np.float32); p = N / cells; img = np.tile(np.float32([58, 36, 20]), (N, N, 1)); z = np.full((N, N), -1., np.float32)
    def strand(u, along, off, w, per, phase, tint):
        nonlocal img, z
        d = (u - off + per / 2) % per - per / 2; m = np.abs(d) < w; prof = np.sqrt(np.clip(1 - (d / w) ** 2, 0, 1)); hgt = prof * .5 + .42 * np.sin(2 * np.pi * along / p + phase); t = m & (hgt > z)
        shade = (.46 + .62 * prof - .18 * d / w) * (.90 + .10 * np.sin(along * .9 + off)) * (.80 + .22 * np.sin(2 * np.pi * along / p + phase)); c = np.float32(tint) * shade[..., None]; img = np.where(t[..., None], c, img); z = np.where(t, hgt, z)
    W = p * .058; T = [214, 172, 112]
    for o in (-.085, .085): strand(yy, xx, p * (.5 + o), W, p, np.pi * (o > 0), T); strand(xx, yy, p * (.5 + o), W, p, np.pi * (o < 0), [206, 163, 104])
    r2 = np.sqrt(2); strand((xx + yy) / r2, (xx - yy) / r2, p / 2 / r2, W * 1.05, p / r2, .8, [198, 154, 97]); strand((xx - yy) / r2, (xx + yy) / r2, p / 2 / r2, W * 1.05, p / r2, 2.6, [220, 178, 118])
    hole = cv2.GaussianBlur((z > -.9).astype(np.float32), (0, 0), p * .03); img *= (.60 + .40 * hole)[..., None]; img = cv2.resize(img, (n, n), interpolation=cv2.INTER_AREA); return np.clip(img * (1 + .10 * (fbm(n, n, 3, 3, 2) - .5))[..., None], 0, 255)
def save(a, name, q=82): Image.fromarray(np.clip(a, 0, 255).astype(np.uint8)).save(os.path.join(OUT, name), quality=q, **({'method': 6} if name.endswith('webp') else {})); print(name, a.shape[1], a.shape[0], os.path.getsize(os.path.join(OUT, name)) // 1024, 'КБ')
def grad(h, pts): x = np.linspace(0, 1, h); return np.interp(x, [p[0] for p in pts], [p[1] for p in pts]).astype(np.float32)[:, None, None]
W = walnut(1024, 2048, 4); C = cane()
save(W, 'walnut.webp', 80); save(C, 'cane.webp', 80)
# детали лёгких шкафов: те же доски, но свет уже нарисован
S = 1.44; px = lambda mm: int(round(mm * S)); row = lambda i, h, w, k=1.: cv2.resize(W[i * 256:(i + 1) * 256], (int(2048 * k), 256))[:h, :w]
bw, bh = 1440, 377; v = cv2.rotate(cv2.resize(W, (1536, 768)), cv2.ROTATE_90_CLOCKWISE); v = np.concatenate([v, v[:, ::-1]], 1)[:bh, :bw]; gx = np.arange(bw) % 180; groove = np.where(gx < 3, .38, np.where(gx < 6, 1.18, 1)).astype(np.float32)[None, :, None]; save(v * .60 * groove, 'back.webp', 72)
ed = row(1, 56, 1440); save(ed * grad(56, [(0, 1.75), (.07, 1.65), (.12, 1.12), (.72, .92), (.86, .55), (.90, .24), (1, .10)]), 'board.webp')
st = cv2.rotate(row(2, 64, 1160), cv2.ROTATE_90_CLOCKWISE); sx = np.interp(np.linspace(0, 1, 64), [0, .05, .12, .2, .26, .74, .8, .88, .95, 1], [.45, 1.35, 1.2, .62, 1.08, 1., .60, 1.15, .95, .32]).astype(np.float32)[None, :, None]; save(st * sx * 1.05, 'stile.webp')
co = row(0, 60, 1475); save(co * grad(60, [(0, 1.7), (.10, 1.5), (.14, .6), (.20, 1.25), (.42, 1.45), (.62, .95), (.70, .48), (.76, 1.2), (.88, .9), (.94, .3), (1, .12)]), 'cornice.webp')
fw, fh = 1572, 150; fr = row(3, fh, fw) * grad(fh, [(0, .55), (.10, 1.), (.8, 1.05), (.95, .8), (1, .4)]); x0, y0, x1, y1 = 58, 20, fw - 58, fh - 26; pan = np.tile(cv2.resize(C, (224, 224), interpolation=cv2.INTER_AREA), (1, 8, 1))[:y1 - y0, :x1 - x0]
ph, pw = pan.shape[:2]; iy, ix = np.mgrid[0:ph, 0:pw]; ed = np.minimum(np.minimum(ix, pw - 1 - ix) * .9, np.minimum(iy * .55, (ph - 1 - iy) * 1.4)); pan = pan * np.clip(.34 + ed / 26, .34, 1)[..., None]; fr[y0:y1, x0:x1] = pan
for k in range(6): c = [.45, .6, 1.3, 1.45, 1.15, .75][k]; a, b, d, e = x0 - 6 + k, y0 - 6 + k, x1 + 6 - k, y1 + 6 - k; fr[b, a:d] *= 2 - c if k > 2 else c; fr[e - 1, a:d] *= c; fr[b:e, a] *= 2 - c if k > 2 else c; fr[b:e, d - 1] *= c
save(fr, 'frieze.webp', 80); save(row(1, 60, 1160) * grad(60, [(0, 1.2), (.1, 1), (.9, .9), (1, .6)]), 'plank.webp')
