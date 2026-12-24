// Общее для всех страниц. Без этого файла магазин тоже работает: все кнопки остаются обычными формами.
(() => {
  let D = {}; try { D = JSON.parse(document.getElementById('gp-i18n')?.textContent || '{}'); } catch {}
  const T = window.gpT = (s, ...v) => (D[s] || s).replace(/\{(\d)\}/g, (m, i) => v[i] ?? ''), base = window.gpBase = document.documentElement.lang === 'ru' ? '' : '/' + document.documentElement.lang;
  const $ = (s, r = document) => r.querySelector(s), csrf = document.body.dataset.csrf; let tt;
  const toast = window.gpToast = (text, link) => { const t = $('.toast'); t.textContent = text; if (link) { const a = document.createElement('a'); a.href = link[0]; a.textContent = link[1]; t.append(' ', a); } t.hidden = false; clearTimeout(tt); tt = setTimeout(() => { t.hidden = true; }, 4500); };
  const send = window.gpSend = async (url, data) => { let r, j; try { r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json', 'X-CSRF': csrf }, body: JSON.stringify(data) }); j = await r.json(); } catch { throw new Error(T('Нет связи с магазином. Проверьте интернет.')); } if (!r.ok) throw new Error(j.error); return j; };
  window.gpCart = n => { const b = $('.cart-n'); b.textContent = n; b.hidden = !n; };
  document.addEventListener('submit', async e => {
    const f = e.target; if (!f.dataset.ajax) return; e.preventDefault(); const b = $('button', f); b.disabled = true;
    try { const j = await send(f.action, { id: f.elements.id.value }); if (f.dataset.ajax === 'cart') { gpCart(j.n); b.textContent = T('Уже в корзине'); toast(j.text, [base + '/cart', T('Открыть корзину')]); } else { b.setAttribute('aria-pressed', j.on); b.textContent = j.on ? b.dataset.on : b.dataset.off; toast(j.text); } } catch (er) { toast(er.message); }
    b.disabled = false;
  });
  document.addEventListener('change', e => { if (e.target.matches('[data-auto]')) e.target.form.requestSubmit(); });
  // адрес нужен не для самовывоза, оплата наличными только для него
  const co = $('.co'); if (co) { const upd = () => { const d = $('[name=delivery]:checked', co), addr = d?.dataset.addr === '1'; $('.addr', co).hidden = !addr; for (const i of ['city', 'address']) co.elements[i].required = addr; const cash = $('[name=pay][value=cash]', co); if (cash) { cash.disabled = addr; cash.closest('.opt').style.opacity = addr ? .5 : 1; if (addr && cash.checked) { const o = $('[name=pay]:not(:disabled)', co); if (o) o.checked = true; } } }; co.addEventListener('change', upd); upd(); co.addEventListener('submit', () => { const b = $('.co-sum .btn', co); setTimeout(() => { b.disabled = true; b.textContent = T('Отправляем…'); }); }); addEventListener('pageshow', () => { const b = $('.co-sum .btn', co); b.disabled = false; b.textContent = T('Заказать'); }); }
  const det = $('.filters'); if (det && matchMedia('(min-width:761px)').matches) det.open = true; else if (det) det.open = false;
  // подсказки поиска
  const inp = $('.find input'), box = document.createElement('ul'); box.className = 'sug'; box.hidden = true; inp.form.append(box); let timer, last = '', cur = -1;
  const close = () => { box.hidden = true; cur = -1; };
  inp.addEventListener('input', () => { clearTimeout(timer); const q = inp.value.trim(); if (q.length < 2) return close(); timer = setTimeout(async () => { last = q; try { const l = await (await fetch(base + '/api/suggest?q=' + encodeURIComponent(q))).json(); if (last !== q || !Array.isArray(l)) return; box.replaceChildren(...l.map(b => { const li = document.createElement('li'), a = document.createElement('a'), im = document.createElement(b.i ? 'img' : 'span'), d = document.createElement('span'), s = document.createElement('small'), p = document.createElement('span'); a.href = b.u; if (b.i) { im.src = b.i; im.alt = ''; } d.textContent = b.t; s.textContent = b.a; d.append(s); p.textContent = b.p; p.className = 'num'; a.append(im, d, p); li.append(a); return li; })); box.hidden = !l.length; cur = -1; } catch {} }, 160); });
  inp.addEventListener('keydown', e => { const l = box.children; if (box.hidden || !l.length) return; if (e.key === 'Escape') close(); else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); l[cur]?.classList.remove('on'); cur = (cur + (e.key === 'ArrowDown' ? 1 : -1) + l.length) % l.length; l[cur].classList.add('on'); } else if (e.key === 'Enter' && cur >= 0) { e.preventDefault(); l[cur].firstChild.click(); } });
  document.addEventListener('click', e => { if (!inp.form.contains(e.target)) close(); });
})();
