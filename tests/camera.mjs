// Camera reading: Chromium's fake camera plays a photo of a braille page (Alice in Wonderland, chapter 1,
// pre-UEB contracted) with the line "the trouble of getting" in the guide band. The view must read it,
// keep it with Add line, and hand it to Braille to text. Run: node tests/camera.mjs   (needs playwright)
// SHOTS=dir saves screenshots.
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const ROOT = fileURLToPath(new URL('../site/', import.meta.url));
const VIDEO = fileURLToPath(new URL('./fixtures/camera-line.mjpeg', import.meta.url));
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png', '.woff2': 'font/woff2', '.webmanifest': 'application/manifest+json' };
const server = http.createServer(async (req, res) => {
  const path = normalize(decodeURIComponent(new URL(req.url, 'http://x').pathname)).replace(/^(\.\.[/\\])+/, '');
  try {
    const file = path.endsWith('/') ? path + 'index.html' : path;
    const body = await readFile(join(ROOT, file));
    res.writeHead(200, { 'content-type': TYPES[extname(file)] || 'application/octet-stream' }); res.end(body);
  } catch { res.writeHead(404); res.end(); }
});
await new Promise((r) => server.listen(0, r));
const base = `http://localhost:${server.address().port}/`;
const browser = await chromium.launch({ args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', `--use-file-for-fake-video-capture=${VIDEO}`] });
const failures = [];
const ctx = await browser.newContext({ viewport: { width: 412, height: 915 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2, permissions: ['camera'] });
const page = await ctx.newPage();
const errs = [];
page.on('pageerror', (e) => errs.push(e.message));
page.on('console', (m) => { if (m.type() === 'error' && !/version\.json|favicon|fonts\.g/.test(m.text() + (m.location().url || ''))) errs.push(m.text()); });
await page.goto(base + '#/translate?dir=dots');
await page.waitForSelector('#trCam:not([hidden])');
await page.click('#trCam');
let text = '';
for (let i = 0; i < 60 && !/trouble/.test(text); i++) { await page.waitForTimeout(250); text = await page.textContent('.cam-now-t'); }
if (!/trouble/.test(text)) failures.push(`camera read "${text}", expected "the trouble of getting"`);
const words = await page.$$eval('.cam-w', (els) => els.map((e) => e.textContent));
if (!words.length) failures.push('no words drawn over the line');
if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/camera-phone.png` });
// Read closely: a second of frames, voted, held on a still picture; Resume goes back to live reading.
await page.click('.cam-deep');
let held = '';
for (let i = 0; i < 40 && !/Held still/.test(held); i++) { await page.waitForTimeout(250); held = await page.textContent('.cam-hint'); }
const close = await page.textContent('.cam-now-t');
if (!/trouble/.test(close)) failures.push(`Read closely gave "${close}" (hint "${held}")`);
if (await page.textContent('.cam-pause') !== 'Resume') failures.push('Read closely did not hold the picture');
if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/camera-close.png` });
if (failures.length) { console.error(failures.join('\n'), errs); process.exit(1); }
await page.click('.cam-add');
await page.click('.cam-pause');
await page.click('.cam-done');
await page.waitForTimeout(300);
if (await page.$('.cam')) failures.push('camera view still open after Use in Braille to text');
const out = await page.textContent('#tbOut');
if (!/trouble/.test(out)) failures.push(`Braille to text shows "${out.slice(0, 80)}" after the camera`);
if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/camera-after.png` });
// Escape closes the view and stops the camera.
await page.click('#trCam'); await page.waitForTimeout(400); await page.keyboard.press('Escape'); await page.waitForTimeout(200);
if (await page.$('.cam')) failures.push('Escape did not close the camera view');
if (errs.length) failures.push(errs.join(' | '));
await browser.close(); server.close();
if (failures.length) { console.error(failures.join('\n')); process.exit(1); }
console.log('camera: read "' + text + '", read closely "' + close + '", and handed it to Braille to text');
