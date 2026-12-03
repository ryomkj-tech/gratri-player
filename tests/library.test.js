// Drives the library in headless Chromium:
//   v1 → v2 upgrade, import (saved, お手本/自分 guessed from the shape), range/mirror/position remembered,
//   naming from the player, コレクション (trick page, memo, adding videos to a trick, rename),
//   ticking a trick into できる技, adding tricks by name, the video list and its filters,
//   reopening, resume after reload, deleting tricks and videos.
// Usage: node tests/library.test.js <page-url> <out-dir> <camera-video> <screen-recording-video> [screenshot-dir]
const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');

const [URL, OUT, VIDEO, SCREEN, SHOTS] = process.argv.slice(2);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const failures = [];
const expect = (ok, label, detail) => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${label}${detail !== undefined ? ` (${detail})` : ''}`);
  if (!ok) failures.push(label);
};

(async () => {
  const browser = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required'] });
  const errors = [];

  // ---- upgrade from the first library version: trick names on clips become tricks ----
  {
    const ctx = await browser.newContext();
    const p = await ctx.newPage();
    p.on('pageerror', (e) => errors.push(e.message));
    await p.goto(new globalThis.URL('manifest.webmanifest', URL).href);
    await p.evaluate(() => new Promise((resolve, reject) => {
      const req = indexedDB.open('gratri', 1);
      req.onupgradeneeded = () => { req.result.createObjectStore('clips', { keyPath: 'id' }); req.result.createObjectStore('files'); };
      req.onsuccess = () => {
        const tx = req.result.transaction('clips', 'readwrite');
        tx.objectStore('clips').put({ id: 'old1', createdAt: 1, name: 'オーリー', fav: false, w: 960, h: 540 });
        tx.objectStore('clips').put({ id: 'old2', createdAt: 2, name: 'オーリー', fav: false, w: 960, h: 540 });
        tx.oncomplete = () => { req.result.close(); resolve(); };
        tx.onerror = () => reject(tx.error);
      };
    }));
    await p.goto(URL);
    await p.waitForFunction(() => window.gratriDebug && gratriDebug.ready, null, { timeout: 20000 });
    const tricks = await p.evaluate(async () => (await import(new URL('js/db.js', location.href).href)).listTricks());
    expect(tricks.length === 1 && tricks[0].name === 'オーリー' && tricks[0].status === 'want', 'upgrade turns existing trick names into the collection', JSON.stringify(tricks.map((t) => t.name)));
    await ctx.close();
  }

  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: SHOTS ? 2 : 1 });
  const page = await context.newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  const shot = async (name) => { if (SHOTS) await page.screenshot({ path: path.join(SHOTS, `${name}.png`) }); };
  const ready = () => page.waitForFunction(() => window.gratriDebug && gratriDebug.ready, null, { timeout: 20000 });
  const st = () => page.evaluate(() => ({
    frame: gratriDebug.frame, total: gratriDebug.total, fps: gratriDebug.fps, range: gratriDebug.range,
    clipId: gratriDebug.clipId, mirrored: gratriDebug.mirrored,
  }));
  const dbCall = (fn) => page.evaluate(async (name) => (await import(new URL('js/db.js', location.href).href))[name](), fn);
  const clips = () => dbCall('listClips');
  const tricks = () => dbCall('listTricks');
  const toastText = () => page.evaluate(() => document.getElementById('toastText').textContent);
  const waitToast = (text) => page.waitForFunction((t) => document.getElementById('toastText').textContent === t
    && document.getElementById('toast').classList.contains('show'), text, { timeout: 8000 }).then(() => true).catch(() => false);
  const grab = async (name) => {
    const { frame, data } = await page.evaluate(() => {
      const v = document.getElementById('video');
      const c = document.createElement('canvas'); c.width = v.videoWidth; c.height = v.videoHeight;
      c.getContext('2d').drawImage(v, 0, 0);
      return { frame: gratriDebug.frame, data: c.toDataURL('image/png') };
    });
    fs.writeFileSync(path.join(OUT, `${name}_${String(frame).padStart(3, '0')}.png`), Buffer.from(data.split(',')[1], 'base64'));
  };
  const waitNewClip = (before) => page.waitForFunction((b) => gratriDebug.ready && gratriDebug.clipId && gratriDebug.clipId !== b, before, { timeout: 20000 });
  const importVideo = async (file) => {
    const before = (await st()).clipId;
    await page.setInputFiles('#file', file);
    await waitNewClip(before);
    await sleep(300);
  };
  const openLibrary = async () => {
    await page.locator('#openLibrary').click();
    await page.waitForSelector('#library.open');
    await page.waitForFunction(() => !document.querySelector('#libList .ghost'));
    await sleep(700);
  };
  const tab = async (name) => { await page.locator('#libTabs button', { hasText: name }).click(); await sleep(500); };
  const rows = () => page.locator('#libList .row:not(.ghost)');
  const rowNames = () => page.locator('#libList .row-name').allTextContents();
  const sheetOpen = (id) => page.waitForSelector(`#${id}.open`).then(() => sleep(450));
  const closeSheetByBackdrop = async () => { await page.mouse.click(195, 60); await sleep(500); };
  const swipe = async (root, fraction) => {
    const knob = await page.locator(`#${root} .swipe-knob`).boundingBox();
    const track = await page.locator(`#${root}`).boundingBox();
    const x0 = knob.x + knob.width / 2, y = knob.y + knob.height / 2;
    await page.mouse.move(x0, y); await page.mouse.down();
    await page.mouse.move(x0 + (track.width - knob.width) * fraction, y, { steps: 12 });
    await page.mouse.up();
  };

  await page.goto(URL);
  await ready();
  expect((await st()).clipId === null, 'first launch shows the sample (not a saved clip)');
  expect(await page.locator('#editClip').isHidden(), 'no tag button for the sample');

  // ---- import a camera video ----
  await importVideo(VIDEO);
  let s = await st();
  expect(s.fps === 60 && s.total === 180, 'imported video plays (60 fps, 180 frames)', `${s.fps}/${s.total}`);
  expect(await waitToast('ライブラリに保存しました'), 'save is confirmed with a toast', await toastText());
  let list = await clips();
  expect(list.length === 1 && list[0].id === s.clipId && list[0].thumb.startsWith('data:image/jpeg'), 'clip and thumbnail are stored on the device', list.length);
  expect(list[0].kind === 'own', 'a camera-shaped video is filed as 自分', list[0].kind);
  const clip1 = s.clipId;

  // ---- range, mirror, position are remembered ----
  for (let k = 0; k < 30; k++) await page.keyboard.press('ArrowRight');
  await sleep(300);
  await page.locator('#btnIn').click(); await sleep(300);
  for (let k = 0; k < 40; k++) await page.keyboard.press('ArrowRight');
  await sleep(300);
  await page.locator('#btnOut').click(); await sleep(300);
  await page.locator('#mirror').click();
  for (let k = 0; k < 20; k++) await page.keyboard.press('ArrowLeft');
  await sleep(1200);
  list = await clips();
  expect(list[0].inF === 30 && list[0].outF === 70 && list[0].pos === 50 && list[0].mirrored === true, 'range, mirror and position are saved', `${list[0].inF}-${list[0].outF} @${list[0].pos} mirror=${list[0].mirrored}`);

  // ---- name it from the player: tag button → clip sheet ----
  expect(await page.locator('#editClip').isVisible(), 'tag button appears for a saved clip');
  await page.locator('#editClip').click();
  await sheetOpen('clipSheet');
  await page.locator('#clipName').fill('ノーリ');
  await page.locator('#clipName').press('Enter');
  await sleep(400);
  await page.locator('#clipName').fill('ノーリー 180');
  await page.locator('#clipName').press('Enter');
  expect(await waitToast('「ノーリー 180」をコレクションに追加しました'), 'a new trick name joins the collection', await toastText());
  await page.locator('#clipLike').click();
  expect(await page.locator('#clipLike .burst').count() === 1, 'favourite plays the heart burst');
  await page.locator('#clipKind button', { hasText: 'お手本' }).click();
  await sleep(400);
  await shot('clip-sheet');
  await page.locator('#clipDone').click();
  await sleep(500);
  list = await clips();
  expect(list[0].name === 'ノーリー 180' && list[0].fav && list[0].kind === 'ref', 'name, favourite and お手本 are saved', `${list[0].name}/${list[0].fav}/${list[0].kind}`);
  let tr = await tricks();
  expect(tr.length === 1 && tr[0].name === 'ノーリー 180', 'fixing a typo does not leave the half name behind', tr.map((t) => t.name).join(','));

  // ---- collection: trick page, memo, add an own video to the trick ----
  await openLibrary();
  expect(await page.locator('#libTabs button[aria-pressed="true"]').textContent() === 'コレクション', 'library opens on コレクション');
  expect((await rowNames()).join('|') === 'ノーリー 180', 'collection lists the trick', (await rowNames()).join('|'));
  expect((await rows().first().locator('.row-sub').textContent()).includes('お手本 1'), 'row shows its video count', await rows().first().locator('.row-sub').textContent());
  await shot('collection');
  await rows().first().locator('.row-open').click();
  await sheetOpen('trickSheet');
  expect(await page.locator('#trickName').inputValue() === 'ノーリー 180' && await page.locator('#trickStatus').textContent() === '練習中', 'trick page shows name and 練習中');
  expect(await page.locator('#refStrip .strip-item').count() === 1 && await page.locator('#ownStrip .strip-item').count() === 0, 'trick page lists the reference video');
  await page.locator('#trickMemo').fill('前足に乗ってから抜く');
  await sleep(900);
  expect((await tricks())[0].memo === '前足に乗ってから抜く', 'memo is saved');
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.locator('#ownStrip .strip-add').click()]);
  await chooser.setFiles(VIDEO);
  await waitNewClip(clip1);
  const clip2 = (await st()).clipId;
  expect(await waitToast('「ノーリー 180」に保存しました'), 'a video added from the trick page joins the trick', await toastText());
  list = await clips();
  const c2 = list.find((c) => c.id === clip2);
  expect(c2 && c2.name === 'ノーリー 180' && c2.kind === 'own', 'it is saved under the trick as 自分', c2 && `${c2.name}/${c2.kind}`);
  expect(!(await page.locator('#library').evaluate((n) => n.classList.contains('open'))), 'and opens in the player');

  // ---- rename from the trick page renames its videos ----
  await openLibrary();
  expect((await rows().first().locator('.row-sub').textContent()).startsWith('お手本 1・自分 1'), 'row counts both videos', await rows().first().locator('.row-sub').textContent());
  await rows().first().locator('.row-open').click();
  await sheetOpen('trickSheet');
  await shot('trick-sheet');
  await page.locator('#trickName').fill('ノーリー180');
  await page.locator('#trickName').press('Enter');
  await sleep(500);
  await page.locator('#trickClose').click();
  await sleep(600);
  list = await clips();
  expect(list.every((c) => c.name === 'ノーリー180') && (await tricks())[0].name === 'ノーリー180', 'renaming the trick renames its videos', list.map((c) => c.name).join(','));

  // ---- video list and filters ----
  await tab('動画');
  expect(await rows().count() === 2, 'video list shows both videos');
  const chips = await page.locator('#libFilters button').allTextContents();
  expect(chips.join('|') === 'すべて|お手本|自分|お気に入り', 'video filters', chips.join('|'));
  expect(await page.locator(`#libList .row[data-id="${clip2}"] .tag-now`).count() === 1, 'the video on screen is marked 再生中');
  for (const [label, n] of [['お手本', 1], ['自分', 1], ['お気に入り', 1], ['すべて', 2]]) {
    await page.locator('#libFilters button', { hasText: label }).click(); await sleep(200);
    expect(await rows().count() === n, `filter ${label} shows ${n}`, await rows().count());
  }
  await shot('videos');

  // ---- reopen the first clip: range, mirror and position come back ----
  await page.locator(`#libList .row[data-id="${clip1}"] .row-open`).click();
  await page.waitForFunction((id) => gratriDebug.ready && gratriDebug.clipId === id, clip1, { timeout: 20000 });
  s = await st();
  expect(s.range[0] === 30 && s.range[1] === 70 && s.frame === 50 && s.mirrored, 'reopened clip restores range, frame and mirror', `${s.range.join('-')} @${s.frame} mirror=${s.mirrored}`);
  await grab('reopen');

  // ---- relaunch: the last clip comes back ----
  await page.reload();
  await ready();
  s = await st();
  expect(s.clipId === clip1 && s.range[0] === 30 && s.range[1] === 70 && s.frame === 50 && s.mirrored, 'relaunch resumes the last clip where it was left', `${s.clipId === clip1} ${s.range.join('-')} @${s.frame}`);
  await grab('resume');

  // ---- tick the trick: it moves to できる技 ----
  await openLibrary();
  expect(await page.locator('#libTabs button[aria-pressed="true"]').textContent() === '動画', 'library remembers the last tab');
  await tab('コレクション');
  await rows().first().locator('.tcheck').click();
  expect(await waitToast('できる技に入れました'), 'ticking confirms with a toast');
  await sleep(400);
  expect(await rows().count() === 0, 'the trick leaves the collection');
  tr = await tricks();
  expect(tr[0].status === 'landed' && tr[0].landedAt > 0, 'status and date are saved', tr[0].status);
  await tab('できる技');
  expect((await rowNames()).join('|') === 'ノーリー180', 'it appears under できる技');

  // ---- add tricks by name ----
  await page.locator('#libAddTrick').click();
  await sheetOpen('newTrickSheet');
  expect(await page.locator('#newTrickTitle').textContent() === 'できる技に追加', 'add sheet targets できる技');
  await page.locator('#newTrickName').fill('オーリー');
  await page.locator('#newTrickName').press('Enter');
  expect(await waitToast('「オーリー」を追加しました'), 'trick added by name');
  await page.locator('#newTrickName').fill('ノーリー180');
  await page.locator('#newTrickName').press('Enter');
  expect(await waitToast('「ノーリー180」はもうできる技にあります'), 'duplicate names are refused', await toastText());
  await page.locator('#newTrickSuggest button', { hasText: 'プレス' }).click();
  expect(await waitToast('「プレス」を追加しました'), 'suggestion chips add in one tap');
  await page.locator('#newTrickClose').click();
  await sleep(500);
  expect(await rows().count() === 3, 'できる技 lists all three', (await rowNames()).join('|'));
  await shot('landed');

  // ---- untick: back to the collection ----
  await page.locator('#libList .row', { hasText: 'ノーリー180' }).locator('.tcheck').click();
  expect(await waitToast('コレクションに戻しました'), 'unticking moves it back');
  await sleep(300);
  await tab('コレクション');
  expect((await rowNames()).join('|') === 'ノーリー180', 'it is back in the collection');

  // ---- delete the trick: its videos stay ----
  await rows().first().locator('.row-open').click();
  await sheetOpen('trickSheet');
  await swipe('swipeTrick', 0.5); await sleep(600);
  expect((await tricks()).length === 3, 'a half swipe does not delete the trick');
  await swipe('swipeTrick', 1); await sleep(900);
  tr = await tricks();
  list = await clips();
  expect(!tr.some((t) => t.name === 'ノーリー180') && list.length === 2 && list.every((c) => !c.name), 'deleting a trick keeps its videos, unnamed', `${tr.length} tricks, ${list.length} clips`);

  // ---- screen recordings are filed as お手本 ----
  if (SCREEN) {
    await page.locator('#libClose').click(); await sleep(400);
    await importVideo(SCREEN);
    const id3 = (await st()).clipId;
    const rec = (await clips()).find((c) => c.id === id3);
    expect(rec && rec.kind === 'ref', 'a screen-recording-shaped video is filed as お手本', rec && `${rec.w}x${rec.h} ${rec.kind}`);
    // remove it again from the player's tag button; the player moves on to the newest remaining video
    await page.locator('#editClip').click();
    await sheetOpen('clipSheet');
    await swipe('swipeDelete', 1);
    await page.waitForFunction((id) => gratriDebug.ready && gratriDebug.clipId && gratriDebug.clipId !== id, id3, { timeout: 20000 });
    await sleep(500);
    if ((await st()).clipId !== clip1) {
      await openLibrary(); await tab('動画');
      await page.locator(`#libList .row[data-id="${clip1}"] .row-open`).click();
      await page.waitForFunction((id) => gratriDebug.ready && gratriDebug.clipId === id, clip1, { timeout: 20000 });
    }
  }

  // ---- delete videos: long press opens the sheet, a full swipe deletes ----
  await openLibrary();
  await tab('動画');
  const r2 = page.locator(`#libList .row[data-id="${clip2}"]`);
  const b2 = await r2.boundingBox();
  await page.mouse.move(b2.x + b2.width / 2, b2.y + b2.height / 2);
  await page.mouse.down(); await sleep(650); await page.mouse.up();
  expect(await page.locator('#clipSheet.open').count() === 1, 'long press opens the clip sheet');
  await sleep(450);
  await swipe('swipeDelete', 0.5); await sleep(600);
  expect((await clips()).length === 2, 'a half swipe does not delete');
  await swipe('swipeDelete', 1); await sleep(900);
  expect((await clips()).length === 1 && await rows().count() === 1, 'a full swipe deletes the clip', (await clips()).length);
  expect((await st()).clipId === clip1, 'deleting another clip leaves the player alone');

  await rows().first().locator('.row-more').click();
  await sheetOpen('clipSheet');
  await swipe('swipeDelete', 1);
  await page.waitForFunction(() => gratriDebug.ready && gratriDebug.clipId === null, null, { timeout: 20000 });
  await sleep(500);
  expect((await clips()).length === 0, 'no videos left after deleting the last one');
  expect((await st()).total === 180, 'player falls back to the sample');
  expect(await page.locator('#libEmptyText').textContent() === 'まだ動画がありません', 'video list shows the empty state');
  expect(await page.locator('#editClip').isHidden(), 'tag button hides again');

  // ---- pick several videos at once ----
  await page.locator('#libClose').click(); await sleep(400);
  const batch = [VIDEO, SCREEN || VIDEO, VIDEO];
  await page.setInputFiles('#file', batch);
  const sawProgress = await page.waitForFunction(() => document.getElementById('toastText').textContent === '取り込み中… 2 / 3',
    null, { timeout: 15000, polling: 50 }).then(() => true).catch(() => false);
  expect(sawProgress, 'progress is shown while several videos are imported');
  const batchDone = await page.waitForFunction(() => document.getElementById('toastText').textContent === 'ライブラリに3本保存しました',
    null, { timeout: 30000 }).then(() => true).catch(() => false);
  expect(batchDone, 'picking three videos saves all three', await toastText());
  list = await clips();
  s = await st();
  expect(list.length === 3 && s.clipId === list[0].id, 'all three are in the library and the last one is on screen', `${list.length} clips`);
  if (SCREEN) expect(list.map((c) => c.kind).join(',') === 'own,ref,own', 'each one gets its own お手本/自分 guess', list.map((c) => c.kind).join(','));

  expect(errors.length === 0, 'no script errors', errors.join(' | '));
  await browser.close();
  if (failures.length) { console.log(`\n${failures.length} check(s) failed`); process.exit(1); }
})().catch((e) => { console.error(e); process.exit(1); });
