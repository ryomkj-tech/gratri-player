// Trick lists: コレクション (tricks to learn, with reference and own videos) and できる技 (tricks already landed).
// Ticking the circle moves a trick from one list to the other.
import * as db from './db.js';
import {
  toast, shake, swipeConfirm, openSheet, closeSheet, el, icon, thumbEl, fmtDay,
  CHEVRON, PLUS, CHECK,
} from './ui.js';

const $ = (id) => document.getElementById(id);
export const BASIC_NAMES = ['オーリー', 'ノーリー', '180', '360', 'プレス', 'バター'];
const STATUS_LABEL = { want: 'コレクション', landed: 'できる技' };

export function createTricks({ data, onOpenClip, onImportFor, onChanged }) {
  const sheet = $('trickSheet'), doneBtn = $('trickDone'), nameIn = $('trickName'), statusEl = $('trickStatus');
  const memoIn = $('trickMemo');
  const strips = { ref: $('refStrip'), own: $('ownStrip') }, counts = { ref: $('refCount'), own: $('ownCount') };
  const newSheet = $('newTrickSheet'), newName = $('newTrickName'), newSuggest = $('newTrickSuggest'), newTitle = $('newTrickTitle');
  let current = null, memoTimer = 0, newStatus = 'want';

  const find = (id) => data().tricks.find((t) => t.id === id);
  const byName = (name) => data().tricks.find((t) => t.name === name);
  function clipsOf(name) {
    const mine = data().clips.filter((c) => c.name === name);
    return { ref: mine.filter((c) => db.clipKind(c) === 'ref'), own: mine.filter((c) => db.clipKind(c) === 'own') };
  }
  const countText = ({ ref, own }) => [ref.length && `お手本 ${ref.length}`, own.length && `自分 ${own.length}`].filter(Boolean).join('・');

  // ---------- list rows ----------
  function checkButton(pressed, big) {
    const b = el('button', big ? 'tcheck big' : 'tcheck');
    b.type = 'button';
    b.setAttribute('aria-pressed', String(pressed));
    b.setAttribute('aria-label', 'できた');
    b.appendChild(icon(CHECK));
    return b;
  }

  function row(t, i) {
    const landed = t.status === 'landed';
    const node = el('li', `row trow${landed ? ' landed' : ''}`);
    node.dataset.id = t.id;
    node.style.setProperty('--i', String(Math.min(i, 12)));
    const cl = clipsOf(t.name);
    const body = el('div', 'row-body');
    const sub = el('div', 'row-sub');
    const parts = [];
    if (landed && t.landedAt) parts.push(`${fmtDay(t.landedAt)}にできた`);
    const ct = countText(cl);
    if (ct) parts.push(ct); else if (!landed) parts.push('動画なし');
    if (t.memo) parts.push(t.memo.split('\n')[0]);
    sub.textContent = parts.join('・');
    body.append(el('div', 'row-name', t.name), sub);
    const open = el('button', 'row-open');
    open.type = 'button';
    open.setAttribute('aria-label', `${t.name}を開く`);
    node.append(checkButton(landed));
    // the collection shows the reference picture; the landed list stays a compact memo
    if (!landed) node.append(thumbEl(cl.ref[0] || cl.own[0], 'row-thumb'));
    node.append(body, icon(CHEVRON, 'row-chev'), open);
    return node;
  }

  function rows(status) {
    const list = data().tricks.filter((t) => t.status === status);
    if (status === 'landed') list.sort((a, b) => (b.landedAt || 0) - (a.landedAt || 0));
    return list.map(row);
  }

  async function setStatus(t, landed) {
    const patch = { status: landed ? 'landed' : 'want', landedAt: landed ? Date.now() : null };
    await db.updateTrick(t.id, patch);
    Object.assign(t, patch);
  }

  // tick in a list: the circle fills and draws its check, then the row slides out to the other list
  async function toggleRow(t, node) {
    if (node.classList.contains('leaving')) return;
    const landed = t.status !== 'landed';
    node.querySelector('.tcheck').setAttribute('aria-pressed', String(landed));
    node.classList.add(landed ? 'checking' : 'unchecking');
    try { await setStatus(t, landed); } catch (e) {
      node.querySelector('.tcheck').setAttribute('aria-pressed', String(!landed));
      toast('保存できませんでした', 'warn');
      return;
    }
    setTimeout(() => {
      node.style.maxHeight = `${node.offsetHeight}px`;
      void node.offsetWidth;
      node.classList.add('leaving');
      setTimeout(() => {
        onChanged();
        toast(landed ? 'できる技に入れました' : 'コレクションに戻しました', landed ? 'ok' : 'info');
      }, 320);
    }, landed ? 560 : 240);
  }

  function bindList(listEl) {
    listEl.addEventListener('click', (e) => {
      const node = e.target.closest('.trow');
      if (!node) return;
      const t = find(node.dataset.id);
      if (!t) return;
      if (e.target.closest('.tcheck')) toggleRow(t, node); else openTrick(t.id);
    });
  }

  // ---------- trick sheet ----------
  function renderStatus() {
    const landed = current.status === 'landed';
    doneBtn.setAttribute('aria-pressed', String(landed));
    statusEl.textContent = landed ? `${current.landedAt ? fmtDay(current.landedAt) : ''}にできた` : '練習中';
    statusEl.classList.toggle('is-landed', landed);
  }

  function renderStrips() {
    const cl = clipsOf(current.name);
    for (const kind of ['ref', 'own']) {
      const items = cl[kind].map((c) => {
        const b = el('button', 'strip-item');
        b.type = 'button';
        b.dataset.id = c.id;
        b.setAttribute('aria-label', `${kind === 'ref' ? 'お手本' : '自分'}の動画を開く`);
        b.appendChild(thumbEl(c));
        return b;
      });
      const add = el('button', 'strip-add');
      add.type = 'button';
      add.dataset.kind = kind;
      add.append(icon(PLUS), el('span', '', '追加'));
      add.setAttribute('aria-label', `${kind === 'ref' ? 'お手本' : '自分'}の動画を追加`);
      strips[kind].replaceChildren(...items, add);
      counts[kind].textContent = items.length ? String(items.length) : '';
    }
  }

  function fitMemo() {
    memoIn.style.height = 'auto';
    memoIn.style.height = `${Math.min(220, Math.max(84, memoIn.scrollHeight + 2))}px`;
  }

  function openTrick(id) {
    const t = find(id);
    if (!t) return;
    current = t;
    nameIn.value = t.name;
    memoIn.value = t.memo || '';
    renderStatus();
    renderStrips();
    trickSwipe.reset();
    openSheet(sheet, {
      onClose: () => { commitMemo(); commitName(); current = null; onChanged(); },
    });
    requestAnimationFrame(fitMemo);
  }

  function commitMemo() {
    clearTimeout(memoTimer);
    if (!current) return;
    const memo = memoIn.value.slice(0, 1000);
    if (memo === (current.memo || '')) return;
    current.memo = memo;
    db.updateTrick(current.id, { memo }).catch(() => toast('メモを保存できませんでした', 'warn'));
  }

  async function commitName() {
    if (!current) return;
    const t = current, old = t.name;
    const name = nameIn.value.trim().slice(0, 40);
    if (!name) { nameIn.value = old; return; }
    if (name === old) return;
    try {
      await db.renameTrick(t.id, name);
    } catch (e) {
      if (current === t) nameIn.value = old;
      toast(e && e.name === 'ConstraintError' ? `「${name}」はもうあります` : '名前を変えられませんでした', 'warn');
      return;
    }
    t.name = name;
    data().clips.forEach((c) => { if (c.name === old) c.name = name; });
  }

  doneBtn.addEventListener('click', async () => {
    if (!current) return;
    const t = current, landed = t.status !== 'landed';
    try { await setStatus(t, landed); } catch (e) { toast('保存できませんでした', 'warn'); return; }
    if (current === t) renderStatus();
    if (landed) toast('できる技に入れました', 'ok');
  });
  nameIn.addEventListener('change', commitName);
  nameIn.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); nameIn.blur(); } });
  memoIn.addEventListener('input', () => { fitMemo(); clearTimeout(memoTimer); memoTimer = setTimeout(commitMemo, 700); });
  memoIn.addEventListener('change', commitMemo);

  Object.values(strips).forEach((strip) => strip.addEventListener('click', (e) => {
    if (!current) return;
    const add = e.target.closest('.strip-add');
    if (add) { onImportFor({ name: current.name, kind: add.dataset.kind }); return; }
    const item = e.target.closest('.strip-item');
    if (item) onOpenClip(item.dataset.id);
  }));

  const trickSwipe = swipeConfirm($('swipeTrick'), async () => {
    const t = current;
    if (!t) return;
    clearTimeout(memoTimer);
    try { await db.deleteTrick(t.id); } catch (e) { toast('削除できませんでした', 'warn'); trickSwipe.reset(); return; }
    current = null;
    setTimeout(() => { closeSheet(); toast('技を削除しました（動画はライブラリに残ります）'); onChanged(); }, 260);
  });
  $('trickClose').addEventListener('click', closeSheet);

  // ---------- adding a trick by name (no video needed) ----------
  function renderNewSuggest() {
    const used = new Set(data().tricks.map((t) => t.name));
    const typed = newName.value.trim();
    const pool = BASIC_NAMES.filter((n) => !used.has(n) && n !== typed);
    newSuggest.replaceChildren(...pool.map((n) => {
      const b = el('button', '', n);
      b.type = 'button';
      b.dataset.name = n;
      return b;
    }));
  }

  function openNew(status) {
    newStatus = status;
    newTitle.textContent = `${STATUS_LABEL[status]}に追加`;
    newName.value = '';
    renderNewSuggest();
    openSheet(newSheet);
    try { newName.focus({ preventScroll: true }); } catch (e) { /* ignore */ }
  }

  async function addNew() {
    const name = newName.value.trim().slice(0, 40);
    if (!name) { shake(newName.parentElement); return; }
    const dup = byName(name);
    if (dup) {
      shake(newName.parentElement);
      toast(`「${name}」はもう${STATUS_LABEL[dup.status]}にあります`, 'warn');
      return;
    }
    try { await db.addTrick(name, newStatus); } catch (e) {
      toast(e && e.name === 'ConstraintError' ? `「${name}」はもうあります` : '追加できませんでした', 'warn');
      return;
    }
    newName.value = '';
    toast(`「${name}」を追加しました`, 'ok');
    await onChanged();
    renderNewSuggest();
  }

  $('newTrickAdd').addEventListener('click', addNew);
  newName.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); addNew(); } });
  newSuggest.addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    newName.value = b.dataset.name;
    addNew();
  });
  $('newTrickClose').addEventListener('click', closeSheet);

  return { rows, bindList, openTrick, openNew };
}
