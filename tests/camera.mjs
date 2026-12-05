// Camera reading: Chromium's fake camera plays a photo of a braille page (Alice in Wonderland, chapter 1,
// pre-UEB contracted) with the line "the trouble of getting" in the guide band. The view must read it,
// pause on it, and close. Run: node tests/camera.mjs   (needs playwright)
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
// Words over the line, then the line in the page memory at the bottom.
let text = '';
for (let i = 0; i < 60 && !/trouble/.test(text); i++) { await page.waitForTimeout(250); text = (await page.$$eval('.cam-w', (els) => els.map((e) => e.textContent))).join(' '); }
if (!/trouble/.test(text)) failures.push(`camera words "${text}", expected "trouble"`);
// Words are shown whole, never cut short ("…" only marks a word going on past the band's edge).
if (await page.$$eval('.cam-w', (els) => els.some((e) => e.textContent.replace(/^…|…$/g, '').includes('…') || e.scrollWidth > e.clientWidth + 1))) failures.push('a word label is cut short');
// One bar with a part per word: words and signs in colour, and no text spilling out of its part.
const chips = await page.$$eval('.cam-bar .cam-part b', (els) => els.map((e) => e.className));
if (!chips.length || !chips.some((c) => /k-contraction/.test(c)) || !chips.some((c) => /k-letter/.test(c))) failures.push(`coloured signs: ${chips.join(', ')}`);
const spill = await page.$$eval('.cam-part', (els) => els.filter((p) => { const r = p.getBoundingClientRect(); return [...p.children].some((c) => { const q = c.getBoundingClientRect(); return q.left < r.left - 1 || q.right > r.right + 1; }); }).map((p) => p.textContent));
if (spill.length) failures.push(`text spills out of its part: ${spill.join(' | ')}`);
if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/camera-phone.png` });
// Braille code: Auto works out from the line that this page is pre-UEB ("trouble" is ⠞⠗⠳⠼, ble).
let autoText = '';
for (let i = 0; i < 30 && !/Pre-UEB/.test(autoText); i++) { autoText = await page.textContent('.cam-code [data-code="auto"]'); if (!/Pre-UEB/.test(autoText)) await page.waitForTimeout(150); }
if (!/Pre-UEB/.test(autoText)) failures.push(`Auto did not settle on pre-UEB: "${autoText}"`);
// Pause holds the picture and its reading; Play goes on.
await page.click('.cam-play');
await page.waitForTimeout(600);
const held = (await page.$$eval('.cam-w', (els) => els.map((e) => e.textContent))).join(' ');
if (await page.getAttribute('.cam-play', 'aria-label') !== 'Play' || !/trouble/.test(held)) failures.push(`pause: "${held}"`);
if (!(await page.$eval('.cam-video', (v) => v.paused))) failures.push('pause did not hold the picture');
// Auto is the code chosen to start with.
const codeOn = () => page.$eval('.cam-code [aria-checked="true"]', (b) => b.dataset.code);
if (await codeOn() !== 'auto') failures.push(`braille code starts on ${await codeOn()}`);
// Choosing a code while paused reads the held line again in it, and is kept for next time.
await page.click('.cam-code [data-code="ueb"]'); await page.waitForTimeout(200);
if (await codeOn() !== 'ueb' || await page.evaluate(() => localStorage.getItem('dots.camCode')) !== '"ueb"') failures.push('UEB was not chosen and kept');
await page.click('.cam-code [data-code="pre"]'); await page.waitForTimeout(200);
const asPre = (await page.$$eval('.cam-w', (els) => els.map((e) => e.textContent))).join(' ');
if (await codeOn() !== 'pre' || !/trouble/.test(asPre)) failures.push(`Pre-UEB: "${asPre}"`);
await page.click('.cam-code [data-code="auto"]');
await page.click('.cam-play');
await page.click('.cam-pace');
if (!(await page.$eval('.cam-pace', (e) => e.checked))) failures.push('battery saver did not switch on');
// Break up words: off by default (one line per word); on shows each word's signs under it.
if (await page.$('.cam-l') || !(await page.$('.cam-w'))) failures.push('signs shown before Break up words');
await page.click('.cam-split'); await page.waitForTimeout(500);
if (!(await page.$('.cam-l')) || await page.$('.cam-w')) failures.push('Break up words did not show the signs alone');
if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/camera-split.png` });
await page.click('.cam-close');
await page.waitForTimeout(300);
if (await page.$('.cam')) failures.push('camera view still open after closing');
// Escape closes the view and stops the camera.
await page.click('#trCam'); await page.waitForTimeout(400); await page.keyboard.press('Escape'); await page.waitForTimeout(200);
if (await page.$('.cam')) failures.push('Escape did not close the camera view');
// The phone's Back button closes the view and stays on the page; closing with X leaves no extra history entry.
await page.click('#trCam'); await page.waitForTimeout(400);
await page.goBack(); await page.waitForTimeout(300);
if (await page.$('.cam')) failures.push('Back did not close the camera view');
if (!/#\/translate/.test(page.url())) failures.push(`Back left the page: ${page.url()}`);
await page.click('#trCam'); await page.waitForTimeout(400); await page.click('.cam-close'); await page.waitForTimeout(300);
if (await page.evaluate(() => history.state?.cam)) failures.push('closing with X left the camera history entry current');
if (errs.length) failures.push(errs.join(' | '));
await browser.close(); server.close();
if (failures.length) { console.error(failures.join('\n')); process.exit(1); }
console.log('camera: read "' + text + '", paused on "' + held + '"');
