// Drives the app in headless Chromium: scrubbing behaviour, then offline start-up of the installed app.
// Usage: node tests/scrub.test.js <page-url> <out-dir>
// Frame grabs are written to <out-dir> and checked against the source frames by compare_frames.py.
const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');

const [URL, OUT] = process.argv.slice(2);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const failures = [];
const expect = (ok, label, detail) => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${label}${detail !== undefined ? ` (${detail})` : ''}`);
  if (!ok) failures.push(label);
};

(async () => {
  const browser = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required'] });
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1 });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(URL);
  await page.waitForFunction(() => !document.getElementById('player').classList.contains('is-loading'), null, { timeout: 20000 });
  await sleep(800);

  const st = () => page.evaluate(() => ({
    frame: gratriDebug.frame, total: gratriDebug.total, fps: gratriDebug.fps, range: gratriDebug.range,
    hudHidden: document.getElementById('hud').classList.contains('is-hidden'),
  }));
  const grab = async (name) => {
    const { frame, data } = await page.evaluate(() => {
      const v = document.getElementById('video');
      const c = document.createElement('canvas'); c.width = v.videoWidth; c.height = v.videoHeight;
      c.getContext('2d').drawImage(v, 0, 0);
      return { frame: gratriDebug.frame, data: c.toDataURL('image/png') };
    });
    fs.writeFileSync(path.join(OUT, `${name}_${String(frame).padStart(3, '0')}.png`), Buffer.from(data.split(',')[1], 'base64'));
  };

  let s = await st();
  expect(s.fps === 60, 'frame rate detected as 60', s.fps);
  expect(s.total === 180, 'sample has 180 frames', s.total);

  for (let k = 0; k < 4; k++) { await page.locator('#btnNext').click(); await sleep(150); }
  s = await st();
  expect(s.frame === 4, 'four taps step four frames', s.frame);
  await grab('tap');

  const nb = await page.locator('#btnNext').boundingBox();
  await page.mouse.move(nb.x + nb.width / 2, nb.y + nb.height / 2);
  await page.mouse.down(); await sleep(2000); await page.mouse.up(); await sleep(300);
  s = await st();
  expect(s.frame >= 18 && s.frame <= 24, 'holding for 2 s steps ~10 frames/s', s.frame);
  await grab('hold');

  const before = s.frame;
  await page.mouse.move(150, 400); await page.mouse.down();
  await page.mouse.move(190, 400, { steps: 6 }); await page.mouse.up(); await sleep(300);
  s = await st();
  expect(s.frame === before + 5, 'dragging 40 px right on the picture moves 5 frames', `${before} -> ${s.frame}`);
  expect(!s.hudHidden, 'a drag does not hide the controls');

  await page.mouse.click(200, 300); await sleep(350);
  expect((await st()).hudHidden, 'a tap on the picture hides the controls');
  await page.mouse.click(200, 300); await sleep(350);
  expect(!(await st()).hudHidden, 'a second tap shows them again');

  await page.locator('#btnIn').click(); await sleep(250);
  const inF = (await st()).frame;
  for (let k = 0; k < 30; k++) await page.keyboard.press('ArrowRight');
  await sleep(500);
  await page.locator('#btnOut').click(); await sleep(400);
  s = await st();
  expect(s.range[0] === inF && s.range[1] === inF + 30, 'IN/OUT set a 31-frame range', s.range.join('-'));
  expect(await page.locator('#rangeClear').isVisible(), 'range pill appears');

  const ob = await page.locator('#overview').boundingBox();
  await page.mouse.click(ob.x + ob.width * 0.5, ob.y + ob.height / 2); await sleep(350);
  s = await st();
  expect(Math.abs(s.frame - (inF + 15)) <= 1, 'seek bar is zoomed to the range', s.frame);

  await page.locator('#btnPlay').click(); await sleep(900);
  s = await st();
  expect(s.frame >= s.range[0] && s.frame <= s.range[1], 'playback loops inside the range', s.frame);
  await page.locator('#btnPlay').click(); await sleep(300);

  await page.locator('#rangeClear').click(); await sleep(400);
  await page.mouse.click(ob.x + ob.width * 0.5, ob.y + ob.height / 2); await sleep(350);
  s = await st();
  expect(Math.abs(s.frame - 90) <= 1, 'after clearing, the seek bar spans the whole clip', s.frame);

  await page.setViewportSize({ width: 844, height: 390 });
  await sleep(500);
  const lb = await page.locator('#btnPrev').boundingBox();
  expect(lb.x < 80 && Math.abs(lb.y + lb.height / 2 - 195) < 20, 'landscape: back button sits at the left edge, centred', `${Math.round(lb.x)},${Math.round(lb.y)}`);
  await page.locator('#btnPrev').click(); await sleep(300);
  expect((await st()).frame === s.frame - 1, 'landscape back button steps one frame');

  // installable app: manifest present, service worker active, and it starts with no network
  const manifestOk = await page.evaluate(async () => {
    const link = document.querySelector('link[rel="manifest"]');
    if (!link) return false;
    const m = await (await fetch(link.href)).json();
    return m.display === 'standalone' && m.icons.length >= 2;
  });
  expect(manifestOk, 'web app manifest is valid');
  const swOk = await page.evaluate(() => Promise.race([
    navigator.serviceWorker.ready.then(() => true),
    new Promise((r) => setTimeout(() => r(false), 8000)),
  ]));
  expect(swOk, 'service worker is active');
  await sleep(500);
  await context.setOffline(true);
  await page.reload();
  const offlineOk = await page.waitForFunction(() => !document.getElementById('player').classList.contains('is-loading'), null, { timeout: 15000 }).then(() => true).catch(() => false);
  expect(offlineOk && (await st()).total === 180, 'app and sample load with no network');
  await context.setOffline(false);

  expect(errors.length === 0, 'no script errors', errors.join(' | '));
  await browser.close();
  if (failures.length) { console.log(`\n${failures.length} check(s) failed`); process.exit(1); }
})().catch((e) => { console.error(e); process.exit(1); });
