// Drives the library in headless Chromium: import → saved to IndexedDB, range/mirror/position remembered,
// naming, favourite, filters, reopening, resume after reload, swipe-to-delete.
// Usage: node tests/library.test.js <page-url> <out-dir> <video-file> [screenshot-dir]
const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');

const [URL, OUT, VIDEO, SHOTS] = process.argv.slice(2);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const failures = [];
const expect = (ok, label, detail) => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${label}${detail !== undefined ? ` (${detail})` : ''}`);
  if (!ok) failures.push(label);
};

(async () => {
  const browser = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required'] });
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: SHOTS ? 2 : 1 });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const shot = async (name) => { if (SHOTS) await page.screenshot({ path: path.join(SHOTS, `${name}.png`) }); };
  const ready = () => page.waitForFunction(() => window.gratriDebug && gratriDebug.ready, null, { timeout: 20000 });
  const st = () => page.evaluate(() => ({
    frame: gratriDebug.frame, total: gratriDebug.total, fps: gratriDebug.fps, range: gratriDebug.range,
    clipId: gratriDebug.clipId, mirrored: gratriDebug.mirrored,
  }));
  const clips = () => page.evaluate(async () => {
    const db = await import(new URL('js/db.js', location.href).href);
    return db.listClips();
  });
  const grab = async (name) => {
    const { frame, data } = await page.evaluate(() => {
      const v = document.getElementById('video');
      const c = document.createElement('canvas'); c.width = v.videoWidth; c.height = v.videoHeight;
      c.getContext('2d').drawImage(v, 0, 0);
      return { frame: gratriDebug.frame, data: c.toDataURL('image/png') };
    });
    fs.writeFileSync(path.join(OUT, `${name}_${String(frame).padStart(3, '0')}.png`), Buffer.from(data.split(',')[1], 'base64'));
  };
  const importVideo = async () => {
    const before = (await st()).clipId;
    await page.setInputFiles('#file', VIDEO);
    await page.waitForFunction((b) => gratriDebug.ready && gratriDebug.clipId && gratriDebug.clipId !== b, before, { timeout: 20000 });
  };
  const openLibrary = async () => {
    await page.locator('#openLibrary').click();
    await page.waitForSelector('#library.open');
    await page.waitForFunction(() => !document.querySelector('#libGrid .ghost'));
    await sleep(600);
  };
  const cards = () => page.locator('#libGrid .card:not(.ghost)');
  const swipe = async (fraction) => {
    const knob = await page.locator('.swipe-knob').boundingBox();
    const track = await page.locator('#swipeDelete').boundingBox();
    const x0 = knob.x + knob.width / 2, y = knob.y + knob.height / 2;
    await page.mouse.move(x0, y); await page.mouse.down();
    await page.mouse.move(x0 + (track.width - knob.width) * fraction, y, { steps: 12 });
    await page.mouse.up();
  };

  await page.goto(URL);
  await ready();
  expect((await st()).clipId === null, 'first launch shows the sample (not a saved clip)');

  // ---- import ----
  await importVideo();
  let s = await st();
  expect(s.fps === 60 && s.total === 180, 'imported video plays (60 fps, 180 frames)', `${s.fps}/${s.total}`);
  await page.waitForFunction(() => document.getElementById('toast').dataset.kind === 'ok', null, { timeout: 5000 }).catch(() => {});
  expect(await page.evaluate(() => document.getElementById('toastText').textContent) === 'ライブラリに保存しました', 'save is confirmed with a toast');
  let list = await clips();
  expect(list.length === 1 && list[0].id === s.clipId && list[0].thumb.startsWith('data:image/jpeg'), 'clip and thumbnail are stored on the device', list.length);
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
  const r = list[0];
  expect(r.inF === 30 && r.outF === 70 && r.pos === 50 && r.mirrored === true, 'range, mirror and position are saved', `${r.inF}-${r.outF} @${r.pos} mirror=${r.mirrored}`);

  // ---- library screen ----
  await openLibrary();
  expect(await cards().count() === 1, 'library shows the saved clip');
  expect(await cards().first().locator('.badge').isVisible(), 'the clip on screen is marked 再生中');
  await shot('library');

  // ---- name + favourite ----
  await cards().first().locator('.card-more').click();
  await page.waitForSelector('#clipSheet.open');
  await sleep(450);
  await page.locator('#clipName').fill('ノーリー 180');
  await page.locator('#clipLike').click();
  expect(await page.locator('#clipLike .burst').count() === 1, 'favourite plays the heart burst');
  await sleep(250);
  await shot('clip-sheet');
  await page.locator('#clipDone').click();
  await sleep(500);
  list = await clips();
  expect(list[0].name === 'ノーリー 180' && list[0].fav === true, 'name and favourite are saved', `${list[0].name}/${list[0].fav}`);
  const chips = await page.locator('#libFilters button').allTextContents();
  expect(chips.join('|') === 'すべて|お気に入り|ノーリー 180', 'filters list favourites and trick names', chips.join('|'));
  expect(await cards().first().locator('.card-name').textContent() === 'ノーリー 180', 'card shows the trick name');

  // ---- second clip, filters ----
  await page.locator('#libFilters button', { hasText: 'すべて' }).click();
  await importVideo();
  expect(!(await page.locator('#library').evaluate((n) => n.classList.contains('open'))), 'adding from the library goes straight to the player');
  const clip2 = (await st()).clipId;
  await page.waitForFunction(() => document.getElementById('toastText').textContent === 'ライブラリに保存しました');
  expect((await clips()).length === 2 && clip2 !== clip1, 'second clip saved', (await clips()).length);
  await openLibrary();
  expect(await cards().count() === 2, 'library shows two clips, newest first');
  await page.locator('#libFilters button', { hasText: 'ノーリー 180' }).click(); await sleep(200);
  expect(await cards().count() === 1, 'trick-name filter narrows the grid');
  await page.locator('#libFilters button', { hasText: 'お気に入り' }).click(); await sleep(200);
  expect(await cards().count() === 1, 'favourites filter narrows the grid');
  await page.locator('#libFilters button', { hasText: 'すべて' }).click(); await sleep(200);
  await shot('library-two');

  // ---- reopen the first clip from the library: range, mirror and position come back ----
  await page.locator(`#libGrid .card[data-id="${clip1}"]`).click();
  await page.waitForFunction((id) => gratriDebug.ready && gratriDebug.clipId === id, clip1, { timeout: 20000 });
  s = await st();
  expect(s.range[0] === 30 && s.range[1] === 70 && s.frame === 50 && s.mirrored, 'reopened clip restores range, frame and mirror', `${s.range.join('-')} @${s.frame} mirror=${s.mirrored}`);
  expect(await page.locator('#rangeClear').isVisible(), 'range pill is back');
  await grab('reopen');

  // ---- relaunch: the last clip comes back ----
  await page.reload();
  await ready();
  s = await st();
  expect(s.clipId === clip1 && s.range[0] === 30 && s.range[1] === 70 && s.frame === 50 && s.mirrored, 'relaunch resumes the last clip where it was left', `${s.clipId === clip1} ${s.range.join('-')} @${s.frame}`);
  await grab('resume');

  // ---- delete: a short swipe springs back, a full swipe deletes ----
  await openLibrary();
  const card2 = page.locator(`#libGrid .card[data-id="${clip2}"]`);
  const b2 = await card2.boundingBox();
  await page.mouse.move(b2.x + b2.width / 2, b2.y + b2.height / 3);
  await page.mouse.down(); await sleep(650); await page.mouse.up();
  expect(await page.locator('#clipSheet.open').count() === 1, 'long press opens the clip sheet');
  await sleep(450);
  await swipe(0.5); await sleep(600);
  expect((await clips()).length === 2, 'a half swipe does not delete');
  await swipe(1); await sleep(900);
  expect((await clips()).length === 1 && await cards().count() === 1, 'a full swipe deletes the clip', (await clips()).length);
  expect((await st()).clipId === clip1, 'deleting another clip leaves the player alone');

  await cards().first().locator('.card-more').click();
  await page.waitForSelector('#clipSheet.open'); await sleep(450);
  await swipe(1);
  await page.waitForFunction(() => gratriDebug.ready && gratriDebug.clipId === null, null, { timeout: 20000 });
  await sleep(500);
  expect((await clips()).length === 0, 'library is empty after deleting the last clip');
  expect((await st()).total === 180, 'player falls back to the sample');
  expect(await page.locator('#libEmptyText').textContent() === 'まだ動画がありません', 'library shows the empty state');
  await shot('library-empty');

  expect(errors.length === 0, 'no script errors', errors.join(' | '));
  await browser.close();
  if (failures.length) { console.log(`\n${failures.length} check(s) failed`); process.exit(1); }
})().catch((e) => { console.error(e); process.exit(1); });
