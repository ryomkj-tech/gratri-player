// Library screen with three tabs:
//   コレクション – tricks to learn (see tricks.js)   できる技 – tricks already landed   動画 – every saved video
// plus the bottom sheet for one video (trick name, お手本/自分, favourite, delete).
import * as db from './db.js';
import { createTricks, BASIC_NAMES } from './tricks.js';
import {
  toast, heartBurst, swipeConfirm, openSheet, closeSheet, sheetIsOpen, segmented,
  el, icon, thumbEl, fmtDate, fmtBytes, HEART,
} from './ui.js';

const $ = (id) => document.getElementById(id);
const TAB_KEY = 'gratri-lib-tab';
const LONG_PRESS_MS = 480;
const FILTERS = [['all', 'すべて'], ['ref', 'お手本'], ['own', '自分'], ['fav', 'お気に入り']];
const EMPTY = {
  want: ['練習したい技はまだありません', '動画に「トリック名」を付けるか、＋ で技を追加すると\nここに並びます'],
  landed: ['できる技はまだありません', 'コレクションの〇にチェックを付けるか、\n＋ で技の名前を追加できます'],
  videos: ['まだ動画がありません', '＋ で取り込んだ動画は、ここに保存されます\n（何本かまとめて選べます）'],
};

export function createLibrary({ onOpen, onDeleted, currentId, onImportFor }) {
  const panel = $('library'), list = $('libList'), filtersEl = $('libFilters');
  const emptyEl = $('libEmpty'), emptyText = $('libEmptyText'), emptyHint = $('libEmptyHint'), foot = $('libFoot');
  const addVideo = $('libAddVideo'), addTrick = $('libAddTrick');
  const sheet = $('clipSheet'), sheetThumb = $('clipThumb'), sheetDate = $('clipDate');
  const likeBtn = $('clipLike'), nameInput = $('clipName'), suggestEl = $('clipSuggest');

  let clips = [], tricks = [], loaded = false, usable = true, filter = 'all', editing = null;
  let tab = 'want';
  try { tab = localStorage.getItem(TAB_KEY) || 'want'; } catch (e) { /* ignore */ }
  if (!EMPTY[tab]) tab = 'want';

  const tricksView = createTricks({
    data: () => ({ clips, tricks }),
    onOpenClip: (id) => onOpen(id),
    onImportFor,
    onChanged: () => refresh(),
  });
  tricksView.bindList(list);

  const tabs = segmented($('libTabs'), (v) => {
    tab = v;
    try { localStorage.setItem(TAB_KEY, v); } catch (e) { /* ignore */ }
    animateEnter();
    render();
  });
  const kindSeg = segmented($('clipKind'), (kind) => {
    if (!editing) return;
    editing.kind = kind;
    db.updateClip(editing.id, { kind }).catch(() => toast('保存できませんでした', 'warn'));
  });

  // ---------- data ----------
  async function refresh() {
    try {
      [clips, tricks] = await Promise.all([db.listClips(), db.listTricks()]);
      usable = true;
    } catch (e) { clips = []; tricks = []; usable = false; }
    loaded = true;
    render();
  }

  // ---------- rendering ----------
  function animateEnter() {
    list.classList.remove('enter');
    void list.offsetWidth;
    list.classList.add('enter');
    clearTimeout(animateEnter.t);
    animateEnter.t = setTimeout(() => list.classList.remove('enter'), 900);
  }

  function render() {
    if (!loaded) return;
    addVideo.hidden = tab !== 'videos';
    addTrick.hidden = tab === 'videos';
    filtersEl.hidden = tab !== 'videos' || clips.length === 0;
    const items = tab === 'videos' ? videoRows() : tricksView.rows(tab);
    list.replaceChildren(...items);
    emptyEl.hidden = items.length > 0;
    if (!items.length) {
      const [text, hint] = !usable ? ['この環境では保存できません', ''] : (tab === 'videos' && clips.length ? ['該当する動画がありません', ''] : EMPTY[tab]);
      emptyText.textContent = text;
      emptyHint.textContent = hint;
      emptyHint.hidden = !hint;
    }
    if (tab === 'videos') {
      const bytes = clips.reduce((s, c) => s + (c.size || 0), 0);
      foot.textContent = clips.length ? `${clips.length} 本・${fmtBytes(bytes)}` : '';
    } else {
      const n = tricks.filter((t) => t.status === tab).length;
      foot.textContent = n ? `${n} 個` : '';
    }
  }

  function renderFilters() {
    filtersEl.replaceChildren(...FILTERS.map(([key, label]) => {
      const b = el('button', '', label);
      b.type = 'button';
      b.dataset.filter = key;
      b.setAttribute('aria-pressed', String(filter === key));
      if (key === 'fav') b.prepend(icon(HEART, 'chip-heart', true));
      return b;
    }));
  }

  function videoRows() {
    renderFilters();
    const shown = clips.filter((c) => (filter === 'fav' ? c.fav : filter === 'all' ? true : db.clipKind(c) === filter));
    return shown.map((c, i) => {
      const node = el('li', 'row vrow');
      node.dataset.id = c.id;
      node.style.setProperty('--i', String(Math.min(i, 12)));
      const body = el('div', 'row-body');
      const sub = el('div', 'row-sub');
      if (c.id === currentId()) sub.appendChild(el('span', 'tag tag-now', '再生中'));
      const kind = db.clipKind(c);
      sub.appendChild(el('span', kind === 'ref' ? 'tag tag-ref' : 'tag', kind === 'ref' ? 'お手本' : '自分'));
      sub.appendChild(el('span', '', fmtDate(c.createdAt)));
      if (c.fav) sub.appendChild(icon(HEART, 'sub-heart', true));
      body.append(el('div', c.name ? 'row-name' : 'row-name unnamed', c.name || '名前なし'), sub);
      const open = el('button', 'row-open');
      open.type = 'button';
      open.setAttribute('aria-label', `${c.name || '名前なし'}を再生`);
      const more = el('button', 'row-more');
      more.type = 'button';
      more.setAttribute('aria-label', '名前・お気に入り・削除');
      more.appendChild(icon('M6 12h.01M12 12h.01M18 12h.01', 'dots'));
      node.append(thumbEl(c, 'row-thumb'), body, open, more);
      return node;
    });
  }

  function renderSkeleton() {
    list.replaceChildren(...Array.from({ length: 4 }, () => {
      const g = el('li', 'row ghost');
      const body = el('div', 'row-body');
      body.append(el('div', 'ghost-line skeleton'), el('div', 'ghost-line short skeleton'));
      g.append(el('div', 'thumb row-thumb skeleton'), body);
      return g;
    }));
    emptyEl.hidden = true;
  }

  // ---------- panel ----------
  function open() {
    panel.hidden = false;
    panel.setAttribute('aria-hidden', 'false');
    void panel.offsetWidth;
    panel.classList.add('open');
    document.documentElement.classList.add('lib-open');
    tabs.set(tab, false);
    animateEnter();
    if (!loaded) renderSkeleton(); else render();
    refresh();
  }
  function close() {
    if (sheetIsOpen()) closeSheet();
    panel.classList.remove('open');
    document.documentElement.classList.remove('lib-open');
    panel.setAttribute('aria-hidden', 'true');
    setTimeout(() => { if (!panel.classList.contains('open')) panel.hidden = true; }, 300);
  }
  const isOpen = () => panel.classList.contains('open');
  $('libClose').addEventListener('click', close);
  addTrick.addEventListener('click', () => tricksView.openNew(tab === 'landed' ? 'landed' : 'want'));

  filtersEl.addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    filter = b.dataset.filter;
    render();
  });

  // video rows: tap = open in the player; "…" or a long press = edit
  let pressTimer = 0, pressX = 0, pressY = 0, suppressClick = false;
  list.addEventListener('pointerdown', (e) => {
    suppressClick = false;
    const r = e.target.closest('.vrow');
    if (!r || e.target.closest('.row-more') || e.button > 0) return;
    pressX = e.clientX; pressY = e.clientY;
    clearTimeout(pressTimer);
    pressTimer = setTimeout(() => { suppressClick = true; openEditor(r.dataset.id); }, LONG_PRESS_MS);
  });
  list.addEventListener('pointermove', (e) => {
    if (Math.hypot(e.clientX - pressX, e.clientY - pressY) > 8) clearTimeout(pressTimer);
  });
  ['pointerup', 'pointercancel', 'pointerleave'].forEach((ev) => list.addEventListener(ev, () => clearTimeout(pressTimer)));
  list.addEventListener('contextmenu', (e) => { if (e.target.closest('.row')) e.preventDefault(); });
  list.addEventListener('click', (e) => {
    const r = e.target.closest('.vrow');
    if (!r) return;
    if (suppressClick) { suppressClick = false; return; }
    if (e.target.closest('.row-more')) openEditor(r.dataset.id); else onOpen(r.dataset.id);
  });

  // ---------- clip sheet ----------
  function openEditor(id) {
    const c = clips.find((x) => x.id === id);
    if (!c) return;
    editing = c;
    sheetThumb.replaceChildren(thumbEl(c));
    sheetDate.textContent = `${fmtDate(c.createdAt)}・${fmtBytes(c.size)}`;
    likeBtn.setAttribute('aria-pressed', String(!!c.fav));
    nameInput.value = c.name || '';
    renderSuggest();
    swipe.reset();
    openSheet(sheet, { onClose: () => { commitName(); editing = null; render(); } });
    kindSeg.set(db.clipKind(c), false);
  }

  // opened from the player's tag button, library closed or not
  async function editClip(id) {
    if (!clips.some((c) => c.id === id)) await refresh();
    openEditor(id);
  }

  // committed on Enter / leaving the field / closing, so half-typed names never become tricks
  async function commitName() {
    if (!editing) return;
    const c = editing;
    const name = nameInput.value.trim().slice(0, 40);
    if (name === (c.name || '')) return;
    c.name = name;
    try {
      const { created, removed } = await db.setClipTrick(c.id, name);
      if (removed) tricks = tricks.filter((t) => t.id !== removed.id);
      if (created) { tricks.unshift(created); toast(`「${name}」をコレクションに追加しました`, 'ok'); }
    } catch (e) { toast('保存できませんでした', 'warn'); }
  }

  function renderSuggest() {
    const cur = nameInput.value.trim();
    const names = [...tricks.filter((t) => t.status === 'want'), ...tricks.filter((t) => t.status !== 'want')].map((t) => t.name);
    const pool = [...names, ...BASIC_NAMES].filter((n, i, a) => a.indexOf(n) === i && n !== cur).slice(0, 8);
    suggestEl.replaceChildren(...pool.map((n) => {
      const b = el('button', '', n);
      b.type = 'button';
      b.dataset.name = n;
      return b;
    }));
  }

  nameInput.addEventListener('change', async () => { await commitName(); renderSuggest(); });
  nameInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); nameInput.blur(); } });
  suggestEl.addEventListener('click', async (e) => {
    const b = e.target.closest('button');
    if (!b || !editing) return;
    nameInput.value = b.dataset.name;
    await commitName();
    renderSuggest();
  });

  likeBtn.addEventListener('click', () => {
    if (!editing) return;
    const fav = !editing.fav;
    editing.fav = fav;
    likeBtn.setAttribute('aria-pressed', String(fav));
    if (fav) heartBurst(likeBtn);
    db.updateClip(editing.id, { fav }).catch(() => toast('保存できませんでした', 'warn'));
  });

  const swipe = swipeConfirm($('swipeDelete'), async () => {
    const c = editing;
    if (!c) return;
    try { await db.deleteClip(c.id); } catch (e) { toast('削除できませんでした', 'warn'); swipe.reset(); return; }
    clips = clips.filter((x) => x.id !== c.id);
    editing = null;
    setTimeout(() => { closeSheet(); toast('削除しました'); onDeleted(c.id); }, 260);
  });

  $('clipDone').addEventListener('click', closeSheet);

  return { open, close, isOpen, refresh, render, editClip, get count() { return clips.length; } };
}
