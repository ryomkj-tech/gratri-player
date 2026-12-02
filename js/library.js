// Library screen: saved clips as a thumbnail grid, filters (favourites, trick names),
// and a bottom sheet per clip to name it, favourite it or delete it.
import * as db from './db.js';
import { toast, heartBurst, swipeConfirm, openSheet, closeSheet, fmtDate, fmtBytes } from './ui.js';

const $ = (id) => document.getElementById(id);
const BASIC_NAMES = ['オーリー', 'ノーリー', '180', '360', 'プレス', 'バター'];
const LONG_PRESS_MS = 480;
const SVG_NS = 'http://www.w3.org/2000/svg';
const HEART = 'M12 20.3s-7.4-4.5-9.2-9.1C1.5 7.9 3.5 4.6 6.9 4.6c2 0 3.6 1.1 5.1 3 1.5-1.9 3.1-3 5.1-3 3.4 0 5.4 3.3 4.1 6.6-1.8 4.6-9.2 9.1-9.2 9.1z';

function icon(path, cls, filled) {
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
const el = (tag, cls, text) => {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text !== undefined) n.textContent = text;
  return n;
};

export function createLibrary({ onOpen, onDeleted, currentId }) {
  const panel = $('library'), grid = $('libGrid'), filtersEl = $('libFilters');
  const emptyEl = $('libEmpty'), emptyText = $('libEmptyText'), emptyHint = $('libEmptyHint'), foot = $('libFoot');
  const sheet = $('clipSheet'), sheetThumb = $('clipThumb'), sheetDate = $('clipDate');
  const likeBtn = $('clipLike'), nameInput = $('clipName'), suggestEl = $('clipSuggest');

  let clips = [], loaded = false, usable = true, filter = 'all', editing = null, nameTimer = 0;

  // ---------- data ----------
  async function refresh() {
    try { clips = await db.listClips(); usable = true; } catch (e) { clips = []; usable = false; }
    loaded = true;
    render();
    return clips;
  }
  function names() {
    const count = new Map();
    for (const c of clips) if (c.name) count.set(c.name, (count.get(c.name) || 0) + 1);
    return [...count.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'ja')).map((e) => e[0]);
  }
  function visible() {
    if (filter === 'fav') return clips.filter((c) => c.fav);
    if (filter.startsWith('name:')) { const n = filter.slice(5); return clips.filter((c) => c.name === n); }
    return clips;
  }
  const save = (id, patch) => db.updateClip(id, patch).catch(() => toast('保存できませんでした', 'warn'));

  // ---------- rendering ----------
  function render() {
    if (!loaded) return;
    renderFilters();
    renderGrid();
    const bytes = clips.reduce((s, c) => s + (c.size || 0), 0);
    foot.textContent = clips.length ? `${clips.length} 本・${fmtBytes(bytes)}` : '';
  }

  function renderFilters() {
    const list = names();
    if (filter.startsWith('name:') && !list.includes(filter.slice(5))) filter = 'all';
    const buttons = [['all', 'すべて'], ['fav', 'お気に入り'], ...list.map((n) => [`name:${n}`, n])].map(([key, label]) => {
      const b = el('button', key === 'fav' ? 'chip-fav' : '', label);
      b.type = 'button';
      b.dataset.filter = key;
      b.setAttribute('aria-pressed', String(filter === key));
      if (key === 'fav') b.prepend(icon(HEART, 'chip-heart', true));
      return b;
    });
    filtersEl.replaceChildren(...buttons);
    filtersEl.hidden = clips.length === 0;
  }

  function card(c, i) {
    const node = el('div', 'card');
    node.dataset.id = c.id;
    node.tabIndex = 0;
    node.setAttribute('role', 'button');
    node.setAttribute('aria-label', `${c.name || '名前なし'}、${fmtDate(c.createdAt)}`);
    node.style.setProperty('--i', String(Math.min(i, 12)));

    const thumb = el('div', 'card-thumb skeleton');
    if (c.thumb) {
      // the whole frame (portrait or landscape) over a blurred copy that fills the square
      const [fill, img] = ['thumb-fill', 'thumb-main'].map((cls) => {
        const im = new Image();
        im.alt = ''; im.decoding = 'async'; im.draggable = false; im.className = cls;
        if (c.mirrored) im.classList.add('mirrored');
        im.src = c.thumb;
        return im;
      });
      img.onload = () => thumb.classList.remove('skeleton');
      thumb.append(fill, img);
    }
    if (c.id === currentId()) thumb.appendChild(el('span', 'badge', '再生中'));
    if (c.fav) thumb.appendChild(icon(HEART, 'card-fav', true));

    const meta = el('div', 'card-meta');
    meta.append(el('div', c.name ? 'card-name' : 'card-name unnamed', c.name || '名前なし'), el('div', 'card-date', fmtDate(c.createdAt)));

    const more = el('button', 'card-more');
    more.type = 'button';
    more.setAttribute('aria-label', '名前・お気に入り・削除');
    more.appendChild(icon('M6 12h.01M12 12h.01M18 12h.01', 'dots'));

    node.append(thumb, meta, more);
    return node;
  }

  function renderGrid() {
    const list = visible();
    grid.replaceChildren(...list.map(card));
    emptyEl.hidden = list.length > 0;
    emptyText.textContent = !usable ? 'この環境では動画を保存できません'
      : clips.length ? '該当する動画がありません' : 'まだ動画がありません';
    emptyHint.hidden = !usable || clips.length > 0;
  }

  function renderSkeleton() {
    const ghosts = Array.from({ length: 4 }, () => {
      const g = el('div', 'card ghost');
      g.append(el('div', 'card-thumb skeleton'), el('div', 'card-meta'));
      g.lastChild.append(el('div', 'ghost-line skeleton'), el('div', 'ghost-line short skeleton'));
      return g;
    });
    grid.replaceChildren(...ghosts);
    emptyEl.hidden = true;
  }

  // ---------- panel ----------
  function open() {
    panel.hidden = false;
    panel.setAttribute('aria-hidden', 'false');
    void panel.offsetWidth;
    panel.classList.add('open');
    grid.classList.add('enter');
    setTimeout(() => grid.classList.remove('enter'), 900);
    if (!loaded) renderSkeleton(); else render();
    refresh();
  }
  function close() {
    if (sheet.classList.contains('open')) closeSheet();
    panel.classList.remove('open');
    panel.setAttribute('aria-hidden', 'true');
    setTimeout(() => { if (!panel.classList.contains('open')) panel.hidden = true; }, 300);
  }
  const isOpen = () => panel.classList.contains('open');
  $('libClose').addEventListener('click', close);

  filtersEl.addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    filter = b.dataset.filter;
    render();
    filtersEl.querySelector('[aria-pressed="true"]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  });

  // tap = open in the player; "…" or a long press = edit
  let pressTimer = 0, pressX = 0, pressY = 0, suppressClick = false;
  grid.addEventListener('pointerdown', (e) => {
    suppressClick = false;
    const c = e.target.closest('.card:not(.ghost)');
    if (!c || e.target.closest('.card-more') || e.button > 0) return;
    pressX = e.clientX; pressY = e.clientY;
    clearTimeout(pressTimer);
    pressTimer = setTimeout(() => { suppressClick = true; openEditor(c.dataset.id); }, LONG_PRESS_MS);
  });
  grid.addEventListener('pointermove', (e) => {
    if (Math.hypot(e.clientX - pressX, e.clientY - pressY) > 8) clearTimeout(pressTimer);
  });
  ['pointerup', 'pointercancel', 'pointerleave'].forEach((ev) => grid.addEventListener(ev, () => clearTimeout(pressTimer)));
  grid.addEventListener('contextmenu', (e) => { if (e.target.closest('.card')) e.preventDefault(); });
  grid.addEventListener('click', (e) => {
    if (suppressClick) { suppressClick = false; return; }
    const c = e.target.closest('.card:not(.ghost)');
    if (!c) return;
    if (e.target.closest('.card-more')) openEditor(c.dataset.id); else onOpen(c.dataset.id);
  });
  grid.addEventListener('keydown', (e) => {
    const c = e.target.closest('.card:not(.ghost)');
    if (c && e.target === c && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); onOpen(c.dataset.id); }
  });

  // ---------- clip sheet ----------
  function openEditor(id) {
    const c = clips.find((x) => x.id === id);
    if (!c) return;
    editing = c;
    sheetThumb.hidden = !c.thumb;
    if (c.thumb) sheetThumb.src = c.thumb;
    sheetThumb.classList.toggle('mirrored', !!c.mirrored);
    sheetDate.textContent = `${fmtDate(c.createdAt)}・${fmtBytes(c.size)}`;
    likeBtn.setAttribute('aria-pressed', String(!!c.fav));
    nameInput.value = c.name || '';
    renderSuggest();
    swipe.reset();
    openSheet(sheet, { onClose: () => { commitName(); editing = null; render(); } });
  }

  function commitName() {
    clearTimeout(nameTimer);
    if (!editing) return;
    const name = nameInput.value.trim().slice(0, 40);
    if (name === (editing.name || '')) return;
    editing.name = name;
    save(editing.id, { name });
  }

  function renderSuggest() {
    const cur = nameInput.value.trim();
    const pool = [...names(), ...BASIC_NAMES].filter((n, i, a) => a.indexOf(n) === i && n !== cur).slice(0, 8);
    suggestEl.replaceChildren(...pool.map((n) => {
      const b = el('button', '', n);
      b.type = 'button';
      b.dataset.name = n;
      return b;
    }));
  }

  nameInput.addEventListener('input', () => { clearTimeout(nameTimer); nameTimer = setTimeout(commitName, 600); });
  nameInput.addEventListener('change', () => { commitName(); renderSuggest(); });
  nameInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); nameInput.blur(); } });
  suggestEl.addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b || !editing) return;
    nameInput.value = b.dataset.name;
    commitName();
    renderSuggest();
  });

  likeBtn.addEventListener('click', () => {
    if (!editing) return;
    const fav = !editing.fav;
    editing.fav = fav;
    likeBtn.setAttribute('aria-pressed', String(fav));
    if (fav) heartBurst(likeBtn);
    save(editing.id, { fav });
  });

  const swipe = swipeConfirm($('swipeDelete'), async () => {
    const c = editing;
    if (!c) return;
    clearTimeout(nameTimer);
    try { await db.deleteClip(c.id); } catch (e) { toast('削除できませんでした', 'warn'); swipe.reset(); return; }
    clips = clips.filter((x) => x.id !== c.id);
    editing = null;
    setTimeout(() => { closeSheet(); toast('削除しました'); onDeleted(c.id); }, 260);
  });

  $('clipDone').addEventListener('click', closeSheet);

  return { open, close, isOpen, refresh, render, get count() { return clips.length; } };
}
