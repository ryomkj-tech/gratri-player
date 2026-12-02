// Small shared pieces of UI: toast, shake, heart burst, swipe-to-confirm, bottom sheets, formatting.

const $ = (id) => document.getElementById(id);
export const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

// ---------- building DOM ----------
const SVG_NS = 'http://www.w3.org/2000/svg';
export const HEART = 'M12 20.3s-7.4-4.5-9.2-9.1C1.5 7.9 3.5 4.6 6.9 4.6c2 0 3.6 1.1 5.1 3 1.5-1.9 3.1-3 5.1-3 3.4 0 5.4 3.3 4.1 6.6-1.8 4.6-9.2 9.1-9.2 9.1z';
export const PLUS = 'M12 5v14M5 12h14';
export const CHEVRON = 'M9.5 6l6 6-6 6';
export const FILM = 'M4 6.5A1.5 1.5 0 0 1 5.5 5h13A1.5 1.5 0 0 1 20 6.5v11a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 17.5zM10 9.5v5l4.2-2.5z';
export const CHECK = 'M7 12.5l3.2 3.2L17 9';

export function el(tag, cls, text) {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text !== undefined) n.textContent = text;
  return n;
}
// stroked icon by default; filled when asked
export function icon(path, cls, filled) {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  if (cls) svg.setAttribute('class', cls);
  const p = document.createElementNS(SVG_NS, 'path');
  p.setAttribute('d', path);
  if (filled) p.setAttribute('fill', 'currentColor');
  svg.appendChild(p);
  return svg;
}

// clip thumbnail: portrait videos fill the box, landscape ones show whole over a blurred copy
export function thumbEl(clip, cls = '') {
  const box = el('div', `thumb ${cls}`);
  if (!clip || !clip.thumb) {
    box.classList.add('thumb-none');
    box.appendChild(icon(FILM));
    return box;
  }
  const portrait = (clip.h || 0) >= (clip.w || 0);
  box.classList.add('skeleton', portrait ? 'is-portrait' : 'is-landscape');
  const img = (c) => {
    const im = new Image();
    im.alt = ''; im.decoding = 'async'; im.draggable = false; im.className = c;
    if (clip.mirrored) im.classList.add('mirrored');
    im.src = clip.thumb;
    return im;
  };
  const main = img('thumb-main');
  main.onload = () => box.classList.remove('skeleton');
  if (!portrait) box.appendChild(img('thumb-fill'));
  box.appendChild(main);
  return box;
}

// segmented control: buttons with data-value, a pill slides under the chosen one
export function segmented(root, onChange) {
  const pill = root.querySelector('.seg-pill');
  const buttons = [...root.querySelectorAll('button[data-value]')];
  let value = null;
  const place = () => {
    const b = buttons.find((x) => x.dataset.value === value);
    if (!b || !b.offsetWidth) return;
    pill.style.width = `${b.offsetWidth}px`;
    pill.style.transform = `translateX(${b.offsetLeft - 3}px)`;
  };
  const set = (v, animate = true) => {
    value = v;
    buttons.forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.value === v)));
    root.classList.toggle('no-anim', !animate);
    place();
    requestAnimationFrame(() => { place(); root.classList.remove('no-anim'); });
  };
  root.addEventListener('click', (e) => {
    const b = e.target.closest('button[data-value]');
    if (!b || b.dataset.value === value) return;
    set(b.dataset.value);
    onChange(value);
  });
  window.addEventListener('resize', place);
  return { set, place, get value() { return value; } };
}

// ---------- toast: kind = info | ok | warn | busy; ms = 0 keeps it up until the next toast ----------
let toastTimer = 0;
export function toast(msg, kind = 'info', ms = 2400) {
  const el = $('toast');
  $('toastText').textContent = msg;
  el.dataset.kind = kind;
  el.classList.remove('anim');
  void el.offsetWidth; // restart the icon animation
  el.classList.add('show', 'anim');
  clearTimeout(toastTimer);
  if (ms > 0) toastTimer = setTimeout(() => el.classList.remove('show'), ms);
}

export function shake(el) {
  el.classList.remove('shake');
  void el.offsetWidth;
  el.classList.add('shake');
}

// like button: pop the heart and throw a ring of dots
export function heartBurst(btn) {
  btn.classList.remove('pop');
  void btn.offsetWidth;
  btn.classList.add('pop');
  const burst = document.createElement('span');
  burst.className = 'burst';
  for (let k = 0; k < 8; k++) {
    const dot = document.createElement('i');
    dot.style.setProperty('--a', `${k * 45}deg`);
    burst.appendChild(dot);
  }
  btn.appendChild(burst);
  setTimeout(() => burst.remove(), 700);
}

// slide the knob to the right end to confirm; let go early and it springs back
export function swipeConfirm(root, onConfirm) {
  const knob = root.querySelector('.swipe-knob');
  let active = false, pid = null, x0 = 0, x = 0, max = 0;
  const set = (v, animate) => {
    x = v;
    root.classList.toggle('anim', !!animate);
    root.style.setProperty('--x', `${v}px`);
    root.style.setProperty('--p', max ? String(v / max) : '0');
  };
  const measure = () => { max = Math.max(1, root.clientWidth - knob.offsetWidth - 8); };
  knob.addEventListener('pointerdown', (e) => {
    if (root.classList.contains('done') || e.button > 0) return;
    measure();
    active = true; pid = e.pointerId; x0 = e.clientX - x;
    try { knob.setPointerCapture(pid); } catch (err) { /* ignore */ }
    root.classList.add('dragging');
  });
  knob.addEventListener('pointermove', (e) => {
    if (active && e.pointerId === pid) set(clamp(e.clientX - x0, 0, max));
  });
  const end = () => {
    if (!active) return;
    active = false;
    root.classList.remove('dragging');
    if (x >= max * 0.88) { set(max, true); root.classList.add('done'); onConfirm(); } else set(0, true);
  };
  knob.addEventListener('pointerup', end);
  knob.addEventListener('pointercancel', end);
  knob.addEventListener('lostpointercapture', end);
  knob.addEventListener('keydown', (e) => {
    if (root.classList.contains('done')) return;
    if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
      e.preventDefault(); measure();
      const next = clamp(x + (e.key === 'ArrowRight' ? max / 4 : -max / 4), 0, max);
      set(next, true);
      if (next >= max) { root.classList.add('done'); onConfirm(); }
    }
  });
  return { reset() { root.classList.remove('done', 'dragging'); set(0, false); } };
}

// ---------- bottom sheets (one open at a time, shared backdrop) ----------
let openEl = null, onCloseCb = null;
export function openSheet(el, { onClose } = {}) {
  if (openEl && openEl !== el) closeSheet();
  const backdrop = $('backdrop');
  openEl = el; onCloseCb = onClose || null;
  document.documentElement.classList.add('sheet-open');
  backdrop.hidden = false;
  el.setAttribute('aria-hidden', 'false');
  requestAnimationFrame(() => { backdrop.classList.add('show'); el.classList.add('open'); });
}
export function closeSheet() {
  if (!openEl) return;
  const el = openEl, cb = onCloseCb, backdrop = $('backdrop');
  openEl = null; onCloseCb = null;
  document.documentElement.classList.remove('sheet-open');
  if (document.activeElement && el.contains(document.activeElement)) document.activeElement.blur();
  backdrop.classList.remove('show');
  el.classList.remove('open');
  el.setAttribute('aria-hidden', 'true');
  setTimeout(() => { if (!openEl) backdrop.hidden = true; }, 300);
  if (cb) cb();
}
export const sheetIsOpen = () => openEl !== null;

export function initSheets() {
  $('backdrop').addEventListener('click', closeSheet);
  // keep a sheet above the on-screen keyboard while typing
  const vv = window.visualViewport;
  if (vv) {
    const update = () => {
      const kb = Math.max(0, window.innerHeight - vv.height - vv.offsetTop);
      document.documentElement.style.setProperty('--kb', `${kb > 40 ? Math.round(kb) : 0}px`);
    };
    vv.addEventListener('resize', update);
    vv.addEventListener('scroll', update);
  }
  // iOS can leave the page scrolled after the keyboard closes
  document.addEventListener('focusout', (e) => {
    if (e.target && e.target.matches && e.target.matches('input')) setTimeout(() => window.scrollTo(0, 0), 60);
  });
}

// ---------- formatting ----------
export function fmtDate(ms) {
  const d = new Date(ms), now = new Date();
  const hm = `${d.getHours()}:${String(d.getMinutes()).padStart(2, '0')}`;
  const md = `${d.getMonth() + 1}月${d.getDate()}日`;
  return `${d.getFullYear() !== now.getFullYear() ? `${d.getFullYear()}年` : ''}${md} ${hm}`;
}
export function fmtDay(ms) {
  const d = new Date(ms), now = new Date();
  return `${d.getFullYear() !== now.getFullYear() ? `${d.getFullYear()}年` : ''}${d.getMonth() + 1}月${d.getDate()}日`;
}
export function fmtBytes(n) {
  if (!n) return '0 MB';
  const mb = n / 1e6;
  if (mb < 1000) return `${mb < 10 ? mb.toFixed(1) : Math.round(mb)} MB`;
  const gb = mb / 1000;
  return `${gb < 10 ? gb.toFixed(1) : Math.round(gb)} GB`;
}
