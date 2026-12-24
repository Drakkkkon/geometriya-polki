// Увеличение снимков на странице книги
(() => {
  const main = document.querySelector('.measure .zoom'), th = [...document.querySelectorAll('.thumbs .zoom')], list = th.length ? th : main ? [main] : []; if (!list.length) return; let i = 0;
  const d = document.createElement('dialog'); d.className = 'lb'; d.setAttribute('aria-label', 'Снимки книги'); d.innerHTML = '<div class="lb-in"><div class="lb-top"><p aria-live="polite"></p><button data-a="-1" aria-label="Предыдущий снимок">‹</button><button data-a="1" aria-label="Следующий снимок">›</button><button data-a="x">Закрыть</button></div><div class="lb-v"><img alt=""></div></div>'; document.body.append(d);
  const im = d.querySelector('img'), v = d.querySelector('.lb-v'), cap = d.querySelector('p');
  const show = n => { i = (n + list.length) % list.length; const a = list[i]; v.classList.remove('big'); im.removeAttribute('srcset'); im.src = a.href; if (a.dataset.set) { im.srcset = a.dataset.set; im.sizes = '100vw'; } im.alt = a.querySelector('img').alt; cap.textContent = `${a.dataset.cap || 'Обложка'}, ${i + 1} из ${list.length}`; };
  document.addEventListener('click', e => { const a = e.target.closest('.zoom'); if (a && !e.ctrlKey && !e.metaKey) { e.preventDefault(); show(+a.dataset.i); d.showModal(); } });
  d.addEventListener('click', e => { const b = e.target.closest('button'); if (b) b.dataset.a === 'x' ? d.close() : show(i + +b.dataset.a); else if (e.target === im) { const r = im.getBoundingClientRect(), fx = (e.clientX - r.left) / r.width, fy = (e.clientY - r.top) / r.height; if (v.classList.toggle('big')) { v.scrollLeft = im.offsetWidth * fx - v.clientWidth / 2; v.scrollTop = im.offsetHeight * fy - v.clientHeight / 2; } } else if (e.target === v) d.close(); });
  d.addEventListener('keydown', e => { if (e.key === 'ArrowLeft') show(i - 1); if (e.key === 'ArrowRight') show(i + 1); });
  let x0 = null; v.addEventListener('pointerdown', e => { x0 = v.classList.contains('big') ? null : e.clientX; }); v.addEventListener('pointerup', e => { if (x0 !== null && Math.abs(e.clientX - x0) > 60) show(i + (e.clientX < x0 ? 1 : -1)); x0 = null; });
})();
