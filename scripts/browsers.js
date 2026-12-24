// Walk through every step of every recording in real browsers, and fail on anything that looks broken.
//
// Playwright is not a dependency of this project, so bring your own:
//   npm install --no-save playwright && npx playwright install chromium firefox webkit
//   node scripts/browsers.js chromium firefox webkit
// With LIVE=1 it also types a site that has no recording, which asks a real resolver.
import { mkdir, readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { decode, tell } from '../src/core/index.js';
import { serve } from '../src/node/serve.js';

const playwright = createRequire(import.meta.url)('playwright');
const traces = new URL('../traces/', import.meta.url);
const json = async (name) => JSON.parse(await readFile(new URL(`${name}.json`, traces), 'utf8'));

const sites = await Promise.all((await json('index')).map(async ({ id }) => ({ id, steps: (await tell(decode(await json(id)))).steps.map((s) => s.id) })));
const screens = {
  desktop: { viewport: { width: 1280, height: 800 }, locale: 'en-US', colorScheme: 'light' },
  phone: { viewport: { width: 390, height: 844 }, locale: 'tr-TR', colorScheme: 'dark' },
};
const shots = process.env.SHOTS;
if (shots) await mkdir(shots, { recursive: true });

const { server, url } = await serve();
const home = url.split('#')[0];
const problems = [];

/** What only some steps have, and what has to be true there. Each returns a complaint, or nothing. */
const CHECKS = {
  async certificate(page) {
    await page.waitForFunction(() => { const all = [...document.querySelectorAll('.chain .check')]; return all.length > 1 && all.slice(0, -1).every((e) => e.matches('.ok, .no')); });
    if (await page.locator('.chain .no').count()) return 'a signature in the chain does not match';
  },
  async request(page) {
    const box = page.locator('.experiment');
    if (!await box.count()) return; // plain http has nothing to break
    const says = () => page.locator('.message').textContent();
    await page.waitForFunction(() => document.querySelector('.message')?.textContent?.startsWith('GET '));
    await box.locator('button').click();
    await page.waitForFunction(() => document.querySelector('.experiment')?.classList.contains('broken') && !document.querySelector('.message')?.textContent?.startsWith('GET '));
    await box.locator('button').click();
    await page.waitForFunction(() => document.querySelector('.message')?.textContent?.startsWith('GET '));
    if (!(await says())?.includes('Host: ')) return 'the request did not come back';
  },
  async pixels(page) {
    const colors = await page.waitForFunction(() => { const c = /** @type {HTMLCanvasElement} */ (document.querySelector('.stage canvas')); const { data } = /** @type {CanvasRenderingContext2D} */ (c.getContext('2d')).getImageData(0, 0, c.width, c.height); return new Set(new Uint32Array(data.buffer)).size > 2; }).catch(() => null);
    if (!colors) return 'nothing was painted';
  },
};

/** What a person would notice about the bytes at a glance. */
const tangled = () => {
  for (const hex of document.querySelectorAll('.hex')) {
    const panel = hex.querySelector('.grid-wrap')?.getBoundingClientRect(), note = hex.querySelector('.inspector')?.getBoundingClientRect();
    const line = [...hex.querySelector('.bytes')?.querySelectorAll('.b') ?? []].map((b) => b.getBoundingClientRect());
    if (!panel || !note || !line.length) return 'a hex panel without bytes or without a note';
    if (new Set(line.map((b) => Math.round(b.top))).size > 1) return 'a line of bytes broke in two';
    if (Math.max(...line.map((b) => b.right)) > panel.right) return 'the bytes stick out of their panel';
    if (note.left < panel.right - 1 && note.right > panel.left + 1 && note.top < panel.bottom - 1 && note.bottom > panel.top + 1) return 'the note covers the bytes';
  }
};

async function walk(name, browser, screen) {
  const context = await browser.newContext({ ...screens[screen], reducedMotion: 'reduce' });
  const page = await context.newPage();
  page.setDefaultTimeout(8000);
  let where = 'home', steps = 0, posing = false;
  const complain = (what) => problems.push(`${name}, ${screen}, ${where}: ${what}`);
  page.on('pageerror', (e) => complain(e.message));
  page.on('console', (m) => { if (m.type() === 'error' && !posing) complain(m.text()); });
  /** Playwright adds a style of its own to take a picture. The page's security policy refuses it, and WebKit says so. */
  const picture = async (of) => {
    if (!shots) return;
    posing = true;
    await page.screenshot({ path: `${shots}/${name}-${screen}-${of}.png` });
    posing = false;
  };
  const look = async () => {
    await page.evaluate(() => new Promise((done) => { requestAnimationFrame(() => requestAnimationFrame(done)); }));
    const wide = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
    if (wide > 0) complain(`${wide} pixels too wide`);
    const mess = await page.evaluate(tangled);
    if (mess) complain(mess);
  };

  /** @param {() => Promise<void>} part One problem must not hide the ones after it. */
  const attempt = (part) => part().catch((e) => complain(e.message.split('\n')[0]));

  await attempt(async () => {
    await page.goto(home);
    await page.waitForSelector('html[data-ready]');
    await page.evaluate(() => document.fonts.ready);
    if (!await page.evaluate(() => [...document.fonts].some((f) => f.status === 'loaded'))) complain('the typeface did not load');
    await look();
    await picture('home');
    await page.fill('input[name=address]', sites[0].id);
    await page.keyboard.press('Enter');
    await page.waitForSelector('.stage h1');
  });
  for (const site of sites) for (const step of site.steps) {
    where = `${site.id}/${step}`;
    await attempt(async () => {
      await page.evaluate((hash) => { location.hash = hash; }, `#/${where}`);
      await page.waitForFunction((id) => document.querySelector('.stage')?.getAttribute('data-step') === id, where);
      if (!(await page.locator('.stage h1').textContent())?.trim()) complain('no title');
      await look();
      const complaint = await CHECKS[step]?.(page);
      if (complaint) complain(complaint);
      if (['certificate', 'request', 'pixels'].includes(step)) await picture(`${site.id}-${step}`);
    });
    steps++;
  }
  if (process.env.LIVE) {
    where = 'a site without a recording';
    await attempt(async () => {
      await page.fill('input[name=address]', 'www.python.org');
      await page.press('input[name=address]', 'Enter');
      await page.waitForFunction(() => document.querySelector('.stage')?.getAttribute('data-step')?.startsWith('www.python.org/'));
      await page.evaluate(() => { location.hash = '#/www.python.org/answer'; });
      await page.waitForFunction(() => document.querySelector('.stage')?.getAttribute('data-step') === 'www.python.org/answer');
      const title = await page.locator('.stage h1').textContent();
      if (!/^\d+\.\d+\.\d+\.\d+$/.test(title?.trim() ?? '')) complain(`the answer was "${title}"`);
      await look();
      steps++;
    });
  }
  await context.close();
  return steps;
}

for (const name of process.argv.slice(2)) {
  const before = problems.length;
  const browser = await playwright[name].launch();
  const steps = await Promise.all(Object.keys(screens).map((screen) => walk(name, browser, screen)));
  console.log(`${name} ${browser.version()}: ${steps.reduce((a, b) => a + b, 0)} steps, ${problems.length - before} problems`);
  await browser.close();
}
server.close();
for (const problem of problems) console.log(`  ${problem}`);
process.exitCode = problems.length ? 1 : 0;
