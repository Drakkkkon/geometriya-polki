// Книжные шкафы: движение вдоль полок, приближение, книга в руках. Две картины на одних данных: лёгкая (HTML и CSS) и зал в 3D (room3d.js, Three.js).
(() => {
  const T = window.gpT, BASE = window.gpBase, $ = (s, r = document) => r.querySelector(s), hall = $('.hall'), room = $('#room'), track = $('.room-track'), D = JSON.parse($('#room-data').textContent), B = D.books;
  const calm = matchMedia('(prefers-reduced-motion: reduce)').matches, media = (k, s, e = 'webp') => `/media/${k.slice(0, 2)}/${k}-${s}.${e}`, money = n => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, '\u00a0') + '\u00a0₸';
  const cabs = [...track.children], tabs = [...document.querySelectorAll('.cab-tabs a')], order = D.cabs.flatMap(c => c.r.flatMap(r => r.map(i => [i[0], i[1], i[2]])));
  const elOf = (id, v) => $(`.bk[data-b="${id}"][data-v="${v}"]`, room);

  // ---------- лёгкие шкафы ----------
  const mmNow = () => $('.row-in', room).getBoundingClientRect().width / 1000; let baseMm = mmNow(); let z = 1; const Z = [1, 1.55, 2.4];
  const setZoom = (nz, cx, cy) => {
    nz = Math.max(Z[0], Math.min(Z.at(-1), nz)); if (Math.abs(nz - z) < .01) return;
    const r = room.getBoundingClientRect(), px = cx ?? r.left + r.width / 2, py = cy ?? r.top + r.height * .55, t0 = track.getBoundingClientRect(), fx = (px - t0.left) / t0.width, fy = (py - t0.top) / t0.height, k = z / nz; z = nz;
    z > 1.01 ? room.style.setProperty('--mm', baseMm * z + 'px') : room.style.removeProperty('--mm'); room.classList.toggle('zoomed', z > 1.05); const t1 = track.getBoundingClientRect(), r1 = room.getBoundingClientRect();
    room.scrollLeft += fx * t1.width + t1.left - px; const want = fy * t1.height + t1.top - Math.min(py, r1.bottom - 60); room.scrollTop += want;
    if (!calm) { const t2 = track.getBoundingClientRect(); track.animate([{ transformOrigin: `${px - t2.left}px ${py - t2.top}px`, transform: `scale(${k})` }, { transformOrigin: `${px - t2.left}px ${py - t2.top}px`, transform: 'none' }], { duration: 380, easing: 'cubic-bezier(.2,.8,.25,1)' }); }
    if (z > 1.4) sharpen(); tools();
  };
  const sharpen = () => { const r = room.getBoundingClientRect(); for (const im of room.querySelectorAll('.bk:not(.face) img:not([data-hi])')) { const b = im.getBoundingClientRect(); if (b.right > r.left - 400 && b.left < r.right + 400) { im.dataset.hi = 1; const s = im.src.replace('-360.', '-800.'), n = new Image(); n.onload = () => { im.src = s; }; n.src = s; } } };
  const center = () => { const m = room.getBoundingClientRect(), c = m.left + m.width / 2; let b = 0, d = 1e9; cabs.forEach((k, i) => { const r = k.getBoundingClientRect(), x = Math.abs(r.left + r.width / 2 - c); if (x < d) { d = x; b = i; } }); return b; };
  const flat = {
    goto(i) { i = Math.max(0, Math.min(cabs.length - 1, i)); const c = cabs[i]; room.scrollTo({ left: c.offsetLeft - (room.clientWidth - c.offsetWidth) / 2, behavior: calm ? 'auto' : 'smooth' }); }, step(d) { this.goto(center() + d); }, index: center,
    zoom(d) { const i = Z.findIndex(v => v >= z - .02); setZoom(Z[Math.max(0, Math.min(Z.length - 1, i + d))]); }, canZoom: d => d > 0 ? z < Z.at(-1) - .01 : z > 1.01,
    rect: (id, v) => elOf(id, v)?.getBoundingClientRect(), hide(id, v, on) { elOf(id, v)?.classList.toggle('away', on); }, focus(id, v) { elOf(id, v)?.focus({ preventScroll: true }); },
    reveal(id, v) { const e = elOf(id, v); if (!e) return; const r = e.getBoundingClientRect(), m = room.getBoundingClientRect(); if (r.left < m.left + 40 || r.right > m.right - 40) room.scrollLeft += r.left - m.left - m.width / 3; }
  };
  addEventListener('resize', () => { if (z === 1) baseMm = mmNow(); });
  let view = flat, evening = (() => { try { const v = localStorage.getItem('gp.light'); if (v) return v === 'eve'; } catch {} return true; })();
  const box = $('.room-tools'); box.hidden = false;
  const tools = () => { const i = view.index(); $('[data-room=in]').disabled = !view.canZoom(1); $('[data-room=out]').disabled = !view.canZoom(-1); $('[data-room=prev]').disabled = i <= 0; $('[data-room=next]').disabled = i >= cabs.length - 1; tabs.forEach((t, k) => k === i ? t.setAttribute('aria-current', 'true') : t.removeAttribute('aria-current')); };
  box.addEventListener('click', e => { const a = e.target.closest('button')?.dataset.room; if (a === 'prev' || a === 'next') view.step(a === 'next' ? 1 : -1); else if (a) view.zoom(a === 'in' ? 1 : -1); tools(); });
  tabs.forEach((t, i) => t.addEventListener('click', e => { e.preventDefault(); view.goto(i); }));
  let raf = 0; room.addEventListener('scroll', () => { raf ||= requestAnimationFrame(() => { raf = 0; tools(); if (z > 1.4) sharpen(); }); }, { passive: true });
  room.addEventListener('keydown', e => { if (e.target !== room) return; if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') { e.preventDefault(); flat.step(e.key === 'ArrowRight' ? 1 : -1); } if (e.key === '+' || e.key === '=') flat.zoom(1); if (e.key === '-') flat.zoom(-1); });
  // мышь тянет полки, как лист
  let drag = null; room.addEventListener('pointerdown', e => { if (e.pointerType !== 'mouse' || e.button) return; drag = { x: e.clientX, y: e.clientY, l: room.scrollLeft, t: room.scrollTop, m: false }; });
  addEventListener('pointermove', e => { if (!drag) return; const dx = e.clientX - drag.x, dy = e.clientY - drag.y; if (!drag.m && Math.hypot(dx, dy) > 6) drag.m = true; if (drag.m) { room.scrollLeft = drag.l - dx; room.scrollTop = drag.t - dy; } });
  addEventListener('pointerup', () => { if (drag?.m) { drag.done = true; const d = drag; setTimeout(() => { if (drag === d) drag = null; }); } else drag = null; });
  room.addEventListener('dragstart', e => e.preventDefault());
  room.addEventListener('wheel', e => { if (!e.ctrlKey) return; e.preventDefault(); setZoom(z * Math.exp(-e.deltaY / 260), e.clientX, e.clientY); }, { passive: false });
  // щипок
  let pin = null; const dist = t => Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY);
  room.addEventListener('touchstart', e => { if (e.touches.length === 2) pin = { d: dist(e.touches), k: 1, x: (e.touches[0].clientX + e.touches[1].clientX) / 2, y: (e.touches[0].clientY + e.touches[1].clientY) / 2 }; }, { passive: true });
  room.addEventListener('touchmove', e => { if (!pin || e.touches.length !== 2) return; e.preventDefault(); pin.k = Math.max(1 / z, Math.min(Z.at(-1) / z, dist(e.touches) / pin.d)); const r = track.getBoundingClientRect(); if (!pin.o) pin.o = `${pin.x - r.left}px ${pin.y - r.top}px`; track.style.transformOrigin = pin.o; track.style.transform = `scale(${pin.k})`; }, { passive: false });
  room.addEventListener('touchend', e => { if (!pin || e.touches.length > 1) return; const p = pin; pin = null; track.style.transform = track.style.transformOrigin = ''; const c = room.style; setZoom(z * p.k, p.x, p.y); track.getAnimations().forEach(a => a.cancel()); });
  room.addEventListener('click', e => {
    if (drag?.done) { drag = null; e.preventDefault(); return; } const a = e.target.closest('.bk');
    if (a) { if (e.ctrlKey || e.metaKey || e.shiftKey) return; e.preventDefault(); take(+a.dataset.b, +a.dataset.v); }
    else if (e.target.closest('.row')) z > 1.05 ? setZoom(1, e.clientX, e.clientY) : setZoom(Z[1], e.clientX, e.clientY);
  });

  // ---------- книга в руках ----------
  let H = null; const pose = (p) => `translate3d(${p.x}px,${p.y}px,${p.z}px) rotateZ(${p.rz}deg) rotateX(${p.rx}deg) rotateY(${p.ry}deg) scale3d(${p.s},${p.s},${p.s})`;
  const fromShelf = (rect, kind, bw, bh, bt, st) => { const sr = st.getBoundingClientRect(), x = rect.left + rect.width / 2 - sr.left - sr.width / 2, y = rect.top + rect.height / 2 - sr.top - sr.height / 2; return { x, y, z: 0, rz: kind === 'l' ? -90 : 0, rx: 0, ry: kind === 'f' ? 0 : 90, s: kind === 'l' ? rect.width / bh : rect.height / bh }; };
  const fmt = n => String(Math.round(n * 10) / 10).replace('.', ',');
  function take(id, v) {
    const b = B[id], at = order.findIndex(o => o[0] === id && o[1] === v), kind = order[at]?.[2] || 's'; if (!b) return; const first = !H; view.reveal(id, v); const rect = view.rect(id, v);
    if (H) { view.hide(H.id, H.v, false); H.el.remove(); }
    const el = document.createElement('div'); el.className = 'hand'; el.setAttribute('role', 'dialog'); el.setAttribute('aria-modal', 'true'); el.setAttribute('aria-label', b.t); if (!first) el.style.setProperty('--first', 0);
    el.innerHTML = `<div class="hand-stage"><div class="hb"><div class="s"></div><div class="b"></div><div class="e"></div><div class="t"></div><div class="u"></div><div class="f"></div></div><span class="hand-dim"></span></div><div class="hand-in"><h2></h2><p class="au"></p><p><small></small></p><p class="hand-price"></p><div class="hand-b"><button class="btn add">${T('В корзину')}</button><a class="btn ghost more">${T('Страница книги')}</a></div><div class="hand-nav"><button aria-label="${T('Книга левее')}" data-n="-1">‹</button><button aria-label="${T('Книга правее')}" data-n="1">›</button><button class="link back" style="width:auto;border:0;font-size:16px">${T('Поставить на место')}</button></div></div>`;
    document.body.append(el); document.documentElement.style.overflow = 'hidden';
    const st = $('.hand-stage', el), hb = $('.hb', el), [h, w, t] = b.d, k = Math.min(st.clientHeight * .7 / h, st.clientWidth * .58 / w, 2.7), bw = w * k, bh = h * k, bt = Math.max(5, t * k);
    for (const [n, x] of [['--bw', bw], ['--bh', bh], ['--bt', bt]]) hb.style.setProperty(n, x + 'px'); hb.style.setProperty('--c', b.c);
    const img = (sel, src, low) => { const f = $(sel, hb), i = new Image(); i.alt = ''; if (low) { i.src = low; const g = new Image(); g.onload = () => { i.src = src; }; g.src = src; } else i.src = src; i.onerror = () => i.remove(); f.append(i); };
    if (b.f) img('.f', media(b.f, 800, 'jpg'), media(b.f, 200)); if (b.k) img('.b', media(b.k, 800, 'jpg')); const sp = D.cabs.flatMap(c => c.r.flat()).find(i => i[0] === id && i[1] === v)?.[7] || b.sp; if (sp) img('.s', media(sp, 800), media(sp, 360));
    $('h2', el).textContent = b.t; $('.au', el).textContent = b.a; $('small', el).textContent = [b.y && T('{0} год', b.y), b.q && T('состояние: {0}', b.q.toLowerCase()), b.n > 1 && T('комплект, томов: {0}', b.n)].filter(Boolean).join(', '); $('.hand-price', el).textContent = b.p ? money(b.p) : T('Цена по запросу');
    $('.more', el).href = b.u; $('.add', el).hidden = !b.p; $('.hand-dim', el).textContent = T('{0} мм', `${fmt(h)} × ${fmt(w)} × ${fmt(t)}`); $('.hand-dim', el).style.cssText = `top:calc(50% + ${bh / 2 + 22}px);left:0;right:0;text-align:center`;
    const rest = { x: 0, y: -8, z: 0, rz: 0, rx: -3, ry: 24, s: 1 }, p = { ...rest }, start = rect ? fromShelf(rect, kind, bw, bh, bt, st) : { ...rest, y: 60 }; H = { el, id, v, kind, hb, st, p, bw, bh, bt, busy: true }; view.hide(id, v, true);
    hb.style.transform = pose(rest); const out = { ...start, z: 130, s: start.s * 1.06, y: start.y - 6 };
    const a = calm ? null : hb.animate([{ transform: pose(start), easing: 'cubic-bezier(.3,0,.4,1)' }, { transform: pose(out), offset: .28, easing: 'cubic-bezier(.25,.6,.2,1)' }, { transform: pose(rest) }], { duration: 820 });
    const ready = () => { if (H?.el === el) { H.busy = false; el.classList.add('settled'); } }; a ? a.finished.then(ready, () => {}) : ready();
    $('.add', el).addEventListener('click', async e => { const q = e.currentTarget; q.disabled = true; try { const j = await gpSend(BASE + '/cart/add', { id }); gpCart(j.n); q.textContent = T('Уже в корзине'); gpToast(j.text, [BASE + '/cart', T('Открыть корзину')]); } catch (er) { gpToast(er.message); } q.disabled = false; });
    el.addEventListener('click', e => { const n = e.target.closest('[data-n]'); if (n) return go(+n.dataset.n); if (e.target.closest('.back')) put(); });
    // вращение
    let g = null; const pts = new Map(); st.addEventListener('pointerdown', e => { if (H.busy) return; st.setPointerCapture(e.pointerId); pts.set(e.pointerId, e); g = { x: e.clientX, y: e.clientY, ry: p.ry, rx: p.rx, s: p.s, m: 0, d: pts.size === 2 ? pd(pts) : 0 }; });
    st.addEventListener('pointermove', e => { if (!g || !pts.has(e.pointerId)) return; pts.set(e.pointerId, e); if (pts.size === 2) { if (g.d) p.s = Math.max(.6, Math.min(2.4, g.s * pd(pts) / g.d)); } else { p.ry = g.ry + (e.clientX - g.x) * .45; p.rx = Math.max(-80, Math.min(80, g.rx - (e.clientY - g.y) * .35)); g.m = Math.max(g.m, Math.hypot(e.clientX - g.x, e.clientY - g.y)); } el.classList.remove('settled'); hb.style.transform = pose(p); });
    const up = e => { pts.delete(e.pointerId); if (g && !pts.size) { if (g.m < 5 && !g.d) { if (!e.target.closest('.hb') && e.type === 'pointerup' && !hit(e)) put(); } g = null; } }; st.addEventListener('pointerup', up); st.addEventListener('pointercancel', up);
    const hit = e => { const r = hb.getBoundingClientRect(), m = 30; return e.clientX > r.left - m && e.clientX < r.right + m && e.clientY > r.top - m && e.clientY < r.bottom + m; };
    st.addEventListener('wheel', e => { e.preventDefault(); p.s = Math.max(.6, Math.min(2.4, p.s * Math.exp(-e.deltaY / 700))); el.classList.remove('settled'); hb.style.transform = pose(p); }, { passive: false });
    $('.back', el).focus({ preventScroll: true }); document.querySelectorAll('body>*:not(.hand):not(.toast)').forEach(x => { x.inert = true; });
  }
  const pd = m => { const [a, b] = [...m.values()]; return Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY); };
  function go(d) { if (!H || H.busy) return; const i = order.findIndex(o => o[0] === H.id && o[1] === H.v), n = order[(i + d + order.length) % order.length]; take(n[0], n[1]); }
  function put() {
    if (!H || H.closing) return; const h = H; h.closing = true; h.el.classList.remove('settled'); document.querySelectorAll('body>*').forEach(x => { x.inert = false; }); document.documentElement.style.overflow = '';
    const rect = view.rect(h.id, h.v), end = () => { view.hide(h.id, h.v, false); h.el.remove(); if (H === h) H = null; view.focus(h.id, h.v); }; if (!rect || calm) return end();
    const ry = ((h.p.ry + 180) % 360 + 360) % 360 - 180, to = fromShelf(rect, h.kind, h.bw, h.bh, h.bt, h.st); h.el.style.pointerEvents = 'none'; h.el.animate([{ opacity: 1 }, { opacity: 1, offset: .75 }, { opacity: .0 }], { duration: 520 });
    h.hb.animate([{ transform: pose({ ...h.p, ry }) }, { transform: pose({ ...to, z: 60 }), offset: .7 }, { transform: pose(to) }], { duration: 520, easing: 'cubic-bezier(.4,0,.3,1)', fill: 'forwards' }).finished.then(end, end);
  }
  document.addEventListener('keydown', e => { if (!H) return; if (e.key === 'Escape') { e.preventDefault(); put(); } else if (e.key === 'ArrowLeft') go(-1); else if (e.key === 'ArrowRight') go(1); else if (e.key === 'Tab') { const f = [...H.el.querySelectorAll('button:not([hidden]),a')], i = f.indexOf(document.activeElement); if (e.shiftKey ? i <= 0 : i === f.length - 1) { e.preventDefault(); f[e.shiftKey ? f.length - 1 : 0].focus(); } } });
  window.gpRoom = { D, take, tools, hall, get inHand() { return !!H; } };

  // ---------- выбор картины ----------
  const b3 = $('[data-mode="3d"]'), bf = $('[data-mode=flat]'); let gl = null, loading = false; const save = m => { try { localStorage.setItem('gp.mode', m); } catch {} }, saved = () => { try { return localStorage.getItem('gp.mode'); } catch { return null; } };
  const load = src => new Promise((ok, no) => { const s = document.createElement('script'); s.src = src; s.onload = ok; s.onerror = () => no(new Error(src)); document.head.append(s); });
  /** 3D сам включается только на компьютерах с настоящей видеокартой. Остальным достаются лёгкие шкафы, 3D можно включить кнопкой. */
  const webgl = strict => { try { const c = document.createElement('canvas').getContext('webgl2', { failIfMajorPerformanceCaveat: strict }); if (!c) return false; c.getExtension('WEBGL_lose_context')?.loseContext(); return true; } catch { return false; } };
  async function to3d() { if (loading || gl) return; loading = true; b3.textContent = T('Открываем…'); try { if (!window.THREE) await load(hall.dataset.three); if (!window.gpRoom3d) await load(hall.dataset.room3d); gl = await window.gpRoom3d.start({ hall, data: D, wood: hall.dataset.wood, cane: hall.dataset.cane, eve: evening, media, take, tools, index: flat.index(), fail: toFlat }); hall.classList.add('gl-on'); hall.classList.remove('lite'); bt?.setAttribute('aria-pressed', 'false'); room.inert = true; view = gl; b3.setAttribute('aria-pressed', 'true'); bf.setAttribute('aria-pressed', 'false'); } catch (e) { console.warn('3D недоступно:', e); toFlat(); gpToast(T('3D на этом устройстве не запустилось. Показываем обычные шкафы.')); } b3.textContent = T('Зал в 3D'); loading = false; tools(); }
  function toFlat() { const i = gl?.index?.() ?? 0; gl?.stop(); const was = gl; gl = null; view = flat; hall.classList.remove('gl-on'); room.inert = false; b3.setAttribute('aria-pressed', 'false'); bf.setAttribute('aria-pressed', 'true'); if (was) flat.goto(i); tools(); }
  if (b3 && webgl(false)) { b3.hidden = false; b3.addEventListener('click', () => { save('3d'); to3d(); }); bf.addEventListener('click', () => { save('flat'); toFlat(); }); const m = saved(), able = !hall.classList.contains('lite') && matchMedia('(pointer:fine) and (min-width:1000px)').matches && !calm && (navigator.deviceMemory || 8) >= 4 && (navigator.hardwareConcurrency || 4) >= 4 && !navigator.connection?.saveData; if (m === '3d' || (m !== 'flat' && able && webgl(true))) (window.requestIdleCallback || setTimeout)(to3d, { timeout: 1500 }); }
  if (location.hash.startsWith('#cab-')) { const i = cabs.findIndex(c => '#' + c.id === location.hash); if (i > 0) room.scrollLeft = cabs[i].offsetLeft - (room.clientWidth - cabs[i].offsetWidth) / 2; }
  // день или вечер, лёгкий вид: выбор помнит браузер
  const keep = (k, v) => { try { localStorage.setItem(k, v); } catch {} }, bl = $('[data-light]'), bt = $('[data-lite]'), light = () => { hall.classList.toggle('day', !evening); if (bl) bl.textContent = T(evening ? 'День' : 'Вечер'); gl?.light(evening); };
  bl?.addEventListener('click', () => { evening = !evening; keep('gp.light', evening ? 'eve' : 'day'); light(); }); light();
  let lite = (() => { try { const v = localStorage.getItem('gp.lite'); if (v) return v === '1'; } catch {} return (navigator.deviceMemory || 8) <= 2 || (navigator.hardwareConcurrency || 8) <= 2 || !!navigator.connection?.saveData; })(); const setLite = () => { hall.classList.toggle('lite', lite); bt?.setAttribute('aria-pressed', lite); };
  bt?.addEventListener('click', () => { lite = !lite; keep('gp.lite', lite ? '1' : '0'); if (lite && gl) toFlat(); setLite(); }); setLite();
  tools();
})();
