// Player: frame-accurate stepping, scrubbing, IN/OUT range, looped slow playback.
// Imported videos are saved to the on-device library and the last one reopens on launch.
import * as db from './db.js';
import { createLibrary } from './library.js';
import { toast, shake, clamp, openSheet, closeSheet, sheetIsOpen, initSheets } from './ui.js';

const SETTINGS_KEY = 'gratri-scrub-settings-v2';
const LAST_CLIP_KEY = 'gratri-last-clip';
const FPS_CANDIDATES = [24, 25, 30, 48, 50, 60, 90, 100, 120, 240];
const BIG_FILE = 40e6; // show "saving…" for files larger than this

const $ = (id) => document.getElementById(id);
const player = $('player'), stage = $('stage'), video = $('video'), hud = $('hud');
const overview = $('overview'), ovFill = $('ovFill'), ovHead = $('ovHead'), rangeClear = $('rangeClear');
const btnPrev = $('btnPrev'), btnNext = $('btnNext'), btnPlay = $('btnPlay'), btnIn = $('btnIn'), btnOut = $('btnOut');
const mirrorBtn = $('mirror'), fsBtn = $('fullscreen'), fileInput = $('file'), emptyEl = $('empty');
const editBtn = $('editClip');

const hasRVFC = 'requestVideoFrameCallback' in HTMLVideoElement.prototype;

// ---------- settings ----------
const DEFAULTS = { holdRate: 10, playRate: 0.5, ppf: 8 };
let settings = { ...DEFAULTS };
try {
  const saved = JSON.parse(localStorage.getItem(SETTINGS_KEY) || 'null');
  if (saved && typeof saved === 'object') settings = { ...DEFAULTS, ...saved };
} catch (e) { /* storage unavailable */ }
const saveSettings = () => { try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings)); } catch (e) { /* ignore */ } };

const readLast = () => { try { return localStorage.getItem(LAST_CLIP_KEY); } catch (e) { return null; } };
const rememberLast = (id) => { try { localStorage.setItem(LAST_CLIP_KEY, id); } catch (e) { /* ignore */ } };
const forgetLast = () => { try { localStorage.removeItem(LAST_CLIP_KEY); } catch (e) { /* ignore */ } };

// ---------- state ----------
const S = {
  token: 0, ready: false, src: null, clipId: null, mirrored: false,
  duration: 0, w: 0, h: 0, fps: 30, total: 1,
  cur: 0, target: 0, inF: 0, outF: 0, rangeSet: false, playing: false,
};

const once = (node, ev) => new Promise((r) => node.addEventListener(ev, r, { once: true }));
const frameTime = (i) => Math.max(0, Math.min((i + 0.5) / S.fps, S.duration - 0.0005));
const timeToFrame = (t) => clamp(Math.floor(t * S.fps + 1e-4), 0, S.total - 1);

function snapFps(raw) {
  let best = null, err = Infinity;
  for (const c of FPS_CANDIDATES) { const e = Math.abs(raw - c) / c; if (e < err) { err = e; best = c; } }
  return err < 0.05 ? best : Math.round(raw);
}

// seek a video element and resolve once the new frame is actually on screen
function seekAndWait(v, t) {
  return new Promise((resolve) => {
    let seeked = false, presented = !hasRVFC, done = false, rid = null, fb = null, guard = null;
    const finish = () => {
      if (done) return; done = true;
      clearTimeout(guard); clearTimeout(fb);
      if (rid !== null && v.cancelVideoFrameCallback) { try { v.cancelVideoFrameCallback(rid); } catch (e) { /* ignore */ } }
      resolve();
    };
    const check = () => { if (seeked && presented) finish(); };
    if (Math.abs(v.currentTime - t) < 1e-7 && !v.seeking) { requestAnimationFrame(finish); return; }
    if (hasRVFC) rid = v.requestVideoFrameCallback(() => { rid = null; presented = true; check(); });
    v.addEventListener('seeked', () => {
      seeked = true;
      if (!presented) fb = setTimeout(() => { presented = true; check(); }, 70);
      check();
    }, { once: true });
    guard = setTimeout(finish, 3000);
    v.currentTime = t;
  });
}

// ---------- rendering ----------
function renderPosition(i) {
  const p = clamp((i - S.inF + 0.5) / (S.outF - S.inF + 1), 0, 1) * 100;
  ovHead.style.left = `${p}%`;
  ovFill.style.width = `${p}%`;
}
function renderRange() {
  overview.classList.toggle('has-range', S.rangeSet);
  rangeClear.hidden = !S.rangeSet;
  renderPosition(S.target);
}

// ---------- seeking: always show the newest requested frame, never queue stale ones ----------
const nat = { seeking: false, pending: null };
function natRequest(i) { nat.pending = i; if (!nat.seeking) natPump(); }
async function natPump() {
  nat.seeking = true;
  while (nat.pending !== null) {
    const i = nat.pending; nat.pending = null;
    const tok = S.token;
    await seekAndWait(video, frameTime(i));
    if (tok !== S.token) { nat.pending = null; break; }
    S.cur = i;
  }
  nat.seeking = false;
}
const busy = () => nat.seeking || nat.pending !== null;
// resolves once the frame on screen has caught up (or after 2 s)
const settled = () => new Promise((resolve) => {
  const t0 = performance.now();
  const check = () => (!busy() || performance.now() - t0 > 2000 ? resolve() : requestAnimationFrame(check));
  check();
});

function requestFrame(i) {
  if (!S.ready) return;
  i = clamp(Math.round(i), S.inF, S.outF);
  if (S.playing) pause(true);
  S.target = i;
  renderPosition(i);
  natRequest(i);
  schedulePersist();
}
const stepBy = (d) => requestFrame(S.target + d);

// ---------- playback (loops IN..OUT) ----------
let playRaf = 0;
function play() {
  if (!S.ready || S.playing) return;
  S.playing = true;
  btnPlay.classList.add('is-playing'); btnPlay.setAttribute('aria-label', '一時停止');
  nat.pending = null;
  video.playbackRate = settings.playRate;
  video.currentTime = frameTime(S.cur >= S.outF ? S.inF : S.cur);
  const p = video.play(); if (p) p.catch(() => pause());
  const loop = () => {
    if (!S.playing) return;
    const endT = Math.min((S.outF + 1) / S.fps, S.duration - 0.002);
    if (video.currentTime >= endT || video.ended) {
      video.currentTime = frameTime(S.inF);
      if (video.paused) video.play().catch(() => {});
    }
    const i = clamp(timeToFrame(video.currentTime), S.inF, S.outF);
    if (i !== S.cur) { S.cur = S.target = i; renderPosition(i); }
    playRaf = requestAnimationFrame(loop);
  };
  playRaf = requestAnimationFrame(loop);
}
function pause(fromRequest) {
  if (!S.playing) return;
  S.playing = false;
  cancelAnimationFrame(playRaf);
  btnPlay.classList.remove('is-playing'); btnPlay.setAttribute('aria-label', '再生');
  video.pause();
  const i = clamp(timeToFrame(video.currentTime), S.inF, S.outF);
  S.target = i;
  if (!fromRequest) { renderPosition(i); natRequest(i); schedulePersist(); }
}
const togglePlay = () => (S.playing ? pause() : play());

// ---------- remembering range, mirror and position per saved clip ----------
let persistTimer = 0, persistDirty = false;
function schedulePersist() {
  if (!S.clipId || !S.ready) return;
  persistDirty = true;
  clearTimeout(persistTimer);
  persistTimer = setTimeout(flushPersist, 600);
}
function flushPersist() {
  clearTimeout(persistTimer);
  if (!persistDirty || !S.clipId) { persistDirty = false; return; }
  persistDirty = false;
  db.updateClip(S.clipId, { inF: S.inF, outF: S.outF, pos: S.target, mirrored: S.mirrored }).catch(() => {});
}

function setClipId(id) {
  S.clipId = id || null;
  editBtn.hidden = !S.clipId;
}

function setMirror(on, persist = true) {
  S.mirrored = on;
  mirrorBtn.setAttribute('aria-pressed', String(on));
  stage.classList.toggle('mirrored', on);
  if (persist) schedulePersist();
}

// small JPEG of the frame on screen, for the library grid
function makeThumb() {
  const w = video.videoWidth, h = video.videoHeight;
  if (!w || !h) return '';
  const k = Math.min(1, 360 / Math.max(w, h));
  const c = document.createElement('canvas');
  c.width = Math.round(w * k); c.height = Math.round(h * k);
  try {
    c.getContext('2d').drawImage(video, 0, 0, c.width, c.height);
    return c.toDataURL('image/jpeg', 0.72);
  } catch (e) { return ''; }
}
// after IN is set, the IN frame becomes the clip's thumbnail
async function refreshThumb() {
  const id = S.clipId, frame = S.inF, tok = S.token;
  if (!id) return;
  await settled();
  if (tok !== S.token || id !== S.clipId || S.cur !== frame || S.playing) return;
  const thumb = makeThumb();
  if (thumb) db.updateClip(id, { thumb }).catch(() => {});
}

// ---------- loading ----------
function setReady(r) { S.ready = r; player.classList.toggle('is-loading', !r); }

// play muted at 1/4 speed for a moment and read the spacing between real frames
function detectFps(v) {
  if (!hasRVFC) return Promise.resolve(null);
  return new Promise((resolve) => {
    const times = [];
    let done = false, id = null;
    const finish = () => {
      if (done) return; done = true;
      if (id !== null && v.cancelVideoFrameCallback) { try { v.cancelVideoFrameCallback(id); } catch (e) { /* ignore */ } }
      v.pause(); v.playbackRate = 1;
      const d = [];
      for (let k = 1; k < times.length; k++) { const x = times[k] - times[k - 1]; if (x > 0.0004) d.push(x); }
      if (d.length < 3) { resolve(null); return; }
      d.sort((a, b) => a - b);
      resolve(snapFps(1 / d[Math.floor(d.length / 2)]));
    };
    const cb = (now, md) => {
      id = null;
      times.push(md.mediaTime);
      if (times.length >= 14) finish(); else id = v.requestVideoFrameCallback(cb);
    };
    id = v.requestVideoFrameCallback(cb);
    v.playbackRate = 0.25;
    const p = v.play(); if (p) p.catch(() => finish());
    setTimeout(finish, 1900);
  });
}

// iOS draws nothing on a seek until the element has played once
async function prime(v) {
  try { v.playbackRate = 1; await v.play(); } catch (e) { /* seeking still works where play is refused */ }
  v.pause();
}

// opts: clipId, fps (skips detection), inF, outF, frame, mirrored
async function loadSource(url, opts = {}) {
  flushPersist();
  const tok = ++S.token;
  pause(true);
  setReady(false);
  emptyEl.hidden = true;
  const prev = S.src;
  S.src = url; S.rangeSet = false; nat.pending = null;
  setClipId(opts.clipId);
  setMirror(!!opts.mirrored, false);
  video.src = url; video.load();
  if (prev && prev !== url && prev.startsWith('blob:')) URL.revokeObjectURL(prev);
  const ok = await Promise.race([
    once(video, 'loadedmetadata').then(() => true),
    once(video, 'error').then(() => false),
  ]);
  if (tok !== S.token) return false;
  if (!ok || !isFinite(video.duration) || !video.duration) {
    setClipId(null);
    toast('この動画は読み込めませんでした', 'warn');
    emptyEl.hidden = false;
    return false;
  }
  S.duration = video.duration; S.w = video.videoWidth; S.h = video.videoHeight;
  let fps = opts.fps;
  if (fps) await prime(video); else fps = await detectFps(video);
  if (tok !== S.token) return false;
  S.fps = fps || 30;
  S.total = Math.max(1, Math.round(S.duration * S.fps));
  S.inF = clamp(opts.inF ?? 0, 0, S.total - 1);
  S.outF = clamp(opts.outF ?? S.total - 1, 0, S.total - 1);
  if (S.outF <= S.inF) { S.inF = 0; S.outF = S.total - 1; }
  S.rangeSet = !(S.inF === 0 && S.outF === S.total - 1);
  const start = clamp(opts.frame ?? S.inF, S.inF, S.outF);
  S.target = start;
  await seekAndWait(video, frameTime(start));
  if (tok !== S.token) return false;
  S.cur = start;
  setReady(true);
  renderRange();
  return true;
}

async function loadSample() {
  const file = video.canPlayType('video/mp4; codecs="avc1.64001F"') ? 'media/sample.mp4' : 'media/sample.webm';
  try {
    const res = await fetch(file);
    if (!res.ok) throw new Error(`status ${res.status}`);
    await loadSource(URL.createObjectURL(await res.blob()));
  } catch (e) {
    emptyEl.hidden = false;
  }
}

async function openClip(id) {
  let rec = null, file = null;
  try { [rec, file] = await Promise.all([db.getClip(id), db.getFile(id)]); } catch (e) { return false; }
  if (!rec || !file) return false;
  const ok = await loadSource(URL.createObjectURL(file), {
    clipId: id, fps: rec.fps, inF: rec.inF, outF: rec.outF, frame: rec.pos, mirrored: rec.mirrored,
  });
  if (ok) rememberLast(id);
  return ok;
}

// set when "追加" is pressed on a trick's page: the next picked video joins that trick
let pendingLink = null;
document.querySelectorAll('label[for="file"]').forEach((l) => l.addEventListener('click', () => { pendingLink = null; }));

// keep a copy of the video now in the player; returns the new id, null on failure, 'quota' when out of space
async function saveImported(f, link, tok, single) {
  const rec = {
    id: db.newId(), createdAt: Date.now(), name: link ? link.name : '', fav: false,
    kind: link ? link.kind : db.guessKind(S.w, S.h),
    fileName: f.name || '', type: f.type || '', size: f.size,
    duration: S.duration, fps: S.fps, w: S.w, h: S.h,
    inF: S.inF, outF: S.outF, pos: S.target, mirrored: S.mirrored, thumb: makeThumb(),
  };
  if (single && f.size > BIG_FILE) toast('ライブラリに保存中…', 'busy', 0);
  try {
    await db.addClip(rec, f);
  } catch (e) {
    const quota = e && e.name === 'QuotaExceededError';
    toast(quota ? '空き容量が足りないため保存できませんでした' : 'ライブラリに保存できませんでした', 'warn', 3200);
    return quota ? 'quota' : null;
  }
  db.persistStorage();
  if (tok === S.token) { setClipId(rec.id); rememberLast(rec.id); schedulePersist(); }
  if (single) toast(rec.name ? `「${rec.name}」に保存しました` : 'ライブラリに保存しました', 'ok');
  return rec.id;
}

// play each picked video (that reads its frame rate and thumbnail), keep a copy in the library;
// with several videos picked, the last one stays on screen
async function importFiles(files) {
  const link = pendingLink;
  pendingLink = null;
  if (lib.isOpen()) lib.close();
  const many = files.length > 1;
  let saved = 0, failed = 0, lastSaved = null;
  for (let k = 0; k < files.length; k++) {
    if (many) toast(`取り込み中… ${k + 1} / ${files.length}`, 'busy', 0);
    const loading = loadSource(URL.createObjectURL(files[k]));
    const tok = S.token;
    const ok = await loading;
    if (S.token !== tok) { // another video was opened meanwhile: stop here
      if (many) toast(`取り込みを止めました（${saved}本保存済み）`, 'warn', 3200);
      return;
    }
    if (!ok) { failed++; continue; }
    const id = await saveImported(files[k], link, tok, !many);
    if (id === 'quota') return;
    if (id) { saved++; lastSaved = id; } else failed++;
  }
  if (!many) return;
  if (failed && lastSaved && S.clipId !== lastSaved) await openClip(lastSaved);
  const where = link ? `「${link.name}」に` : 'ライブラリに';
  toast(failed ? `${saved}本を保存しました（${failed}本は読み込めませんでした）` : `${where}${saved}本保存しました`, saved ? 'ok' : 'warn', 3200);
}

fileInput.addEventListener('change', () => {
  const files = fileInput.files ? [...fileInput.files] : [];
  fileInput.value = '';
  if (files.length) importFiles(files);
});

// ---------- library ----------
const lib = createLibrary({
  currentId: () => S.clipId,
  onImportFor: (link) => { pendingLink = link; fileInput.click(); },
  onOpen: async (id) => {
    lib.close();
    if (id === S.clipId && S.ready) return;
    if (!(await openClip(id))) toast('この動画を開けませんでした', 'warn');
  },
  onDeleted: async (id) => {
    if (readLast() === id) forgetLast();
    if (id !== S.clipId) return;
    setClipId(null); persistDirty = false;
    const rest = await db.listClips().catch(() => []);
    if (rest.length && await openClip(rest[0].id)) { lib.render(); return; }
    await loadSample();
    lib.render();
  },
});
$('openLibrary').addEventListener('click', () => { pause(); lib.open(); });
editBtn.addEventListener('click', () => { if (S.clipId) { pause(); lib.editClip(S.clipId); } });

// ---------- IN / OUT ----------
function afterRangeChange() {
  S.rangeSet = !(S.inF === 0 && S.outF === S.total - 1);
  renderRange();
  requestFrame(clamp(S.target, S.inF, S.outF));
  schedulePersist();
}
btnIn.addEventListener('click', () => {
  if (!S.ready) return;
  pause();
  if (S.target >= S.outF) { shake(btnIn); toast('IN は OUT より前のコマにしてください', 'warn'); return; }
  S.inF = S.target; afterRangeChange();
  refreshThumb();
});
btnOut.addEventListener('click', () => {
  if (!S.ready) return;
  pause();
  if (S.target <= S.inF) { shake(btnOut); toast('OUT は IN より後ろのコマにしてください', 'warn'); return; }
  S.outF = S.target; afterRangeChange();
});
rangeClear.addEventListener('click', () => { S.inF = 0; S.outF = S.total - 1; afterRangeChange(); });

// ---------- gestures ----------
function toggleHud() { hud.classList.toggle('is-hidden'); }

// drag = scrub; on the picture a short tap shows/hides the controls
function bindJog(node, direction, tapToggles) {
  let active = false, sx = 0, sf = 0, pid = null, moved = false, t0 = 0;
  node.addEventListener('pointerdown', (e) => {
    if (e.button > 0) return;
    active = true; moved = false; pid = e.pointerId; sx = e.clientX; sf = S.target; t0 = performance.now();
    try { node.setPointerCapture(pid); } catch (err) { /* ignore */ }
    node.classList.add('dragging');
    wake();
  });
  node.addEventListener('pointermove', (e) => {
    if (!active || e.pointerId !== pid) return;
    const dx = e.clientX - sx;
    if (Math.abs(dx) > 6) moved = true;
    if (!moved || !S.ready) return;
    const f = sf + Math.round(direction * dx / settings.ppf);
    if (f !== S.target) requestFrame(f);
  });
  const end = () => {
    if (!active) return;
    active = false; node.classList.remove('dragging');
    if (tapToggles && !moved && performance.now() - t0 < 350) toggleHud();
  };
  node.addEventListener('pointerup', end);
  node.addEventListener('pointercancel', () => { moved = true; end(); });
  node.addEventListener('lostpointercapture', end);
}
bindJog(stage, 1, true); // on the picture: drag right = forward

let wheelAcc = 0;
const onWheel = (e) => {
  e.preventDefault();
  wheelAcc += Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
  const steps = Math.trunc(wheelAcc / 24);
  if (steps) { wheelAcc -= steps * 24; stepBy(steps); }
};
stage.addEventListener('wheel', onWheel, { passive: false });
overview.addEventListener('wheel', onWheel, { passive: false });

(function bindOverview() {
  let active = false, pid = null;
  const seekTo = (e) => {
    const r = overview.getBoundingClientRect();
    const span = S.outF - S.inF + 1;
    requestFrame(S.inF + Math.floor(clamp((e.clientX - r.left) / r.width, 0, 1) * span));
  };
  overview.addEventListener('pointerdown', (e) => {
    if (!S.ready) return;
    active = true; pid = e.pointerId;
    try { overview.setPointerCapture(pid); } catch (err) { /* ignore */ }
    overview.classList.add('dragging');
    wake();
    seekTo(e);
  });
  overview.addEventListener('pointermove', (e) => { if (active && e.pointerId === pid) seekTo(e); });
  ['pointerup', 'pointercancel', 'lostpointercapture'].forEach((ev) => overview.addEventListener(ev, () => { active = false; overview.classList.remove('dragging'); }));
})();

// tap = one frame, hold = continuous stepping that never skips a frame
function bindStep(btn, dir) {
  let holding = false, timer = null, raf = 0, last = 0;
  const tick = (now) => {
    if (!holding) return;
    const interval = 1000 / settings.holdRate;
    if (now - last >= interval && !busy()) {
      const before = S.target;
      stepBy(dir);
      if (S.target === before) { stop(); shake(btn); return; }
      last = Math.max(last + interval, now - interval);
    }
    raf = requestAnimationFrame(tick);
  };
  const stop = () => {
    clearTimeout(timer); holding = false; cancelAnimationFrame(raf);
    btn.classList.remove('pressed', 'holding');
  };
  btn.addEventListener('pointerdown', (e) => {
    if (!S.ready || e.button > 0) return;
    e.preventDefault();
    try { btn.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
    wake();
    btn.classList.add('pressed');
    stepBy(dir);
    timer = setTimeout(() => {
      holding = true; btn.classList.add('holding');
      last = performance.now();
      raf = requestAnimationFrame(tick);
    }, 320);
  });
  btn.addEventListener('pointerup', stop);
  btn.addEventListener('pointercancel', stop);
  btn.addEventListener('lostpointercapture', stop);
  btn.addEventListener('contextmenu', (e) => e.preventDefault());
  btn.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); stepBy(dir); } });
}
bindStep(btnPrev, -1);
bindStep(btnNext, 1);
btnPlay.addEventListener('click', togglePlay);

mirrorBtn.addEventListener('click', () => setMirror(!S.mirrored));

if (document.fullscreenEnabled) {
  fsBtn.hidden = false;
  fsBtn.addEventListener('click', () => {
    const req = document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen();
    if (req && req.catch) req.catch(() => {});
  });
}

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    if (sheetIsOpen()) closeSheet(); else if (lib.isOpen()) lib.close();
    return;
  }
  if (sheetIsOpen() || lib.isOpen()) return;
  if (e.target && e.target.closest && e.target.closest('input')) return;
  if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
    e.preventDefault();
    if (!e.repeat || !busy()) stepBy(e.key === 'ArrowRight' ? 1 : -1);
  } else if (e.key === ' ' && !(e.target && e.target.closest && e.target.closest('button'))) {
    e.preventDefault(); togglePlay();
  } else if (e.key === 'i' || e.key === 'I') btnIn.click();
  else if (e.key === 'o' || e.key === 'O') btnOut.click();
  else if (e.key === 'h' || e.key === 'H') toggleHud();
});
document.addEventListener('touchstart', () => {}, { passive: true });

// keep the screen awake while studying a clip (ignored where not allowed)
let wakeLock = null;
function wake() {
  if (wakeLock || !navigator.wakeLock) return;
  navigator.wakeLock.request('screen').then((l) => { wakeLock = l; l.addEventListener('release', () => { wakeLock = null; }); }).catch(() => {});
}
document.addEventListener('visibilitychange', () => { if (document.hidden) { pause(); flushPersist(); } });
window.addEventListener('pagehide', flushPersist);

window.addEventListener('resize', () => {
  if (S.ready) renderPosition(S.target);
});

// ---------- settings sheet ----------
const settingGroups = document.querySelectorAll('.chips[data-key]');
$('openSettings').addEventListener('click', () => openSheet($('sheet')));
function renderChips() {
  settingGroups.forEach((g) => {
    g.querySelectorAll('button').forEach((b) => b.setAttribute('aria-pressed', String(String(settings[g.dataset.key]) === b.dataset.value)));
  });
}
settingGroups.forEach((g) => {
  g.addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    settings[g.dataset.key] = Number(b.dataset.value);
    saveSettings();
    renderChips();
    if (g.dataset.key === 'playRate' && S.playing) video.playbackRate = settings.playRate;
  });
});

// read-only hook for automated checks
window.gratriDebug = {
  get frame() { return S.cur; }, get target() { return S.target; }, get total() { return S.total; },
  get fps() { return S.fps; }, get range() { return [S.inF, S.outF]; },
  get clipId() { return S.clipId; }, get mirrored() { return S.mirrored; }, get ready() { return S.ready; },
};

// ---------- start: reopen the last clip, otherwise the sample ----------
initSheets();
renderChips();
(async () => {
  const last = readLast();
  if (last && await openClip(last)) return;
  if (last) forgetLast();
  await loadSample();
})();

// installable app: keep the player and the sample available offline
if ('serviceWorker' in navigator && location.protocol !== 'file:') {
  window.addEventListener('load', () => { navigator.serviceWorker.register('sw.js').catch(() => {}); });
}
