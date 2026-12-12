// Store screenshot harness, step 1 of 2: runs the REAL extension on seeded demo data and
// saves raw UI captures. Step 2 (frame.js) composes them into the captioned 1280x800 set.
//
//   npm i --no-save playwright-core && npx playwright-core install chromium
//   THEME=dark node scripts/store-shots/capture.js
//   THEME=star node scripts/store-shots/capture.js
//   node scripts/store-shots/frame.js            # → docs/store/assets/screenshot-*.png
//
// It runs a scratch copy of the extension (in .work/, gitignored) with page access
// pre-granted, open shadow roots so the overlays can be clipped, and a 4x favicon canvas
// for the living-mark close-up. The shipped extension is never modified. Demo sites are
// served by request interception, so nothing goes to the network.
const { chromium } = require('playwright-core');
const fs = require('fs');
const path = require('path');

const SRC = path.resolve(__dirname, '../../extension');
const WORK = path.join(__dirname, '.work');
const EXT = path.join(WORK, 'ext');
const RAW = path.join(WORK, 'raw');
const PROFILE = path.join(WORK, 'profile');
const LN = require(path.join(SRC, 'lib/legacynames.js'));
const THEME = process.env.THEME || 'dark';

for (const d of [EXT, PROFILE]) fs.rmSync(d, { recursive: true, force: true });
fs.mkdirSync(RAW, { recursive: true });
fs.cpSync(SRC, EXT, { recursive: true });
const mf = JSON.parse(fs.readFileSync(path.join(EXT, 'manifest.json'), 'utf8'));
mf.host_permissions = ['<all_urls>'];
fs.writeFileSync(path.join(EXT, 'manifest.json'), JSON.stringify(mf, null, 2));
{
  const p = path.join(EXT, 'newtab/newtab.js');
  let t = fs.readFileSync(p, 'utf8');
  t = t.replace('favCanvas.width = favCanvas.height = FAV_S;', 'favCanvas.width = favCanvas.height = FAV_S * 4;');
  t = t.replace('x.clearRect(0, 0, S, S);', 'x.setTransform(4, 0, 0, 4, 0, 0); x.clearRect(0, 0, S, S);');
  fs.writeFileSync(p, t);
}
for (const f of ['overlay/overlay.js', 'overlay/snooze-overlay.js']) {
  const p = path.join(EXT, f);
  fs.writeFileSync(p, fs.readFileSync(p, 'utf8').replace("attachShadow({ mode: 'closed' })", "attachShadow({ mode: 'open' })"));
}

const H = 3600e3, NOW = Date.now();
const SITES = {
  'longreads.com': '#c8713a', 'use-the-index-luke.com': '#5b7a99', 'craigmod.com': '#6f8f6a',
  'www.notion.so': '#9b9a97', 'permaculturenews.org': '#8a9a3b', 'theatlantic.com': '#b23b3b',
  'aworkinglibrary.com': '#7a5ea8', 'www.nytimes.com': '#d8d2c8', 'github.com': '#6e7681',
  'news.ycombinator.com': '#ff6600', 'www.chase.com': '#1d4f91',
};
const REC = [
  { url: 'https://longreads.com/2026/11/the-engineer-who-left-google/', title: 'The engineer who left Google to grow rice', ago: 2 * H, revisits: 5,
    content: 'After twelve years she quit Google and moved north to farm a terraced hillside above the river. The first season the rice failed. The second it did not.' },
  { url: 'https://use-the-index-luke.com/sql/clustering/index-only-scan', title: 'Postgres index-only scans, explained simply', ago: 4 * H,
    content: 'An index-only scan answers the query from the index alone, never touching the table heap, as long as the visibility map is current.' },
  { url: 'https://craigmod.com/essays/calm-software/', title: 'A field guide to calm software', ago: 5 * H, autoClosed: true,
    content: 'Calm software respects attention. It does its work and then gets out of the way.' },
  { url: 'https://www.notion.so/team/Quarterly-planning-board', title: 'Quarterly planning board', ago: 6 * H, contentLess: true },
  { url: 'https://permaculturenews.org/terraced-rice-primer/', title: 'Terraced rice farming, a beginner’s primer', ago: 27 * H, autoClosed: true,
    content: 'Terraces hold water on a slope; rice wants standing water. Start small, farm the contour, and let the hill decide.' },
  { url: 'https://aworkinglibrary.com/writing/walked-away', title: 'Why I walked away from Big Tech', ago: 29 * H,
    content: 'The quiet arithmetic of choosing to farm instead of code, and what the soil gave back.' },
  { url: 'https://theatlantic.com/technology/tech-exodus-back-to-the-land/', title: 'Tech exodus: the new back-to-the-land movement', ago: 31 * H,
    content: 'From engineer to farmer: a generation leaves the office for the field.' },
];
const SNOOZED = [
  { url: 'https://www.nytimes.com/2026/12/10/books/review/best-books.html', title: 'The 10 best books of the year', returnIn: 7 * H },
  { url: 'https://github.com/momentmaker/kept/pull/48', title: 'Review: snooze picker keyboard layer', returnIn: 40 * H },
  { url: 'https://news.ycombinator.com/item?id=4218', title: 'Ask HN: How do you keep a calm browser?', returnIn: -1 * H, backNow: true },
];
const RSS_URL = 'https://www.theverge.com/rss/index.xml';
const RSS_ITEMS = [
  { title: 'Chrome ships a calmer new-tab API for extensions', link: 'https://www.theverge.com/a' },
  { title: 'The case for software that does less', link: 'https://www.theverge.com/b' },
  { title: 'A week with the quietest browser yet', link: 'https://www.theverge.com/c' },
  { title: 'Why your tab bar is a to-do list you never agreed to', link: 'https://www.theverge.com/d' },
];

const page404 = (host) => `<!doctype html><html><head><title>${host}</title><link rel="icon" href="/favicon.svg"></head>
<body style="margin:0;background:#15110e;color:#e9e1d6;font:16px/1.6 Georgia,serif"><div style="max-width:620px;margin:90px auto;opacity:.18">
<h1>${host}</h1><p>${'Lorem ipsum dolor sit amet, consectetur adipiscing elit. '.repeat(14)}</p></div></body></html>`;
const favicon = (c) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><rect x="2" y="2" width="28" height="28" rx="7" fill="${c}"/></svg>`;

(async () => {
  const ctx = await chromium.launchPersistentContext(PROFILE, {
    executablePath: process.env.CHROME || chromium.executablePath(), headless: true, viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1,
    colorScheme: THEME === 'light' ? 'light' : 'dark',
    args: ['--headless=new', `--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`],
  });
  await ctx.route(/^https?:\/\//, (route) => {
    const u = new URL(route.request().url());
    if (u.pathname === '/favicon.svg' && SITES[u.host]) return route.fulfill({ contentType: 'image/svg+xml', body: favicon(SITES[u.host]) });
    if (SITES[u.host]) return route.fulfill({ contentType: 'text/html', body: page404(u.host) });
    return route.abort();
  });
  let [sw] = ctx.serviceWorkers();
  if (!sw) sw = await ctx.waitForEvent('serviceworker');
  const ID = sw.url().split('/')[2];
  const X = (p) => `chrome-extension://${ID}/${p}`;

  // Visit every demo URL once so Chrome's favicon store has an icon for each.
  const visit = await ctx.newPage();
  for (const r of [...REC, ...SNOOZED]) { await visit.goto(r.url); await visit.waitForTimeout(250); }
  await visit.goto('https://www.chase.com/'); await visit.waitForTimeout(250);
  await visit.close();

  const putSnoozes = () => sw.evaluate(async ({ SNOOZED, NOW }) => {
    let i = 100;
    for (const s of SNOOZED) {
      const t = NOW - 3600e3;
      await self.kept.store.put({ id: 'snz-' + (i++), url: s.url, host: new URL(s.url).host, title: s.title, content: '', excerpt: '',
        timestamp: t, lastAccessed: t, contentLess: true, snoozeState: s.backNow ? 'back-now' : 'snoozed', returnAt: NOW + s.returnIn });
    }
    await self.kept.store.remove('demo-bank');
    search.buildFrom(await self.kept.store.getAll());
  }, { SNOOZED, NOW });

  await sw.evaluate(async ({ REC, NOW, THEME, RSS_URL, RSS_ITEMS, LN }) => {
    const store = self.kept.store;
    let i = 0;
    for (const r of REC) {
      const t = NOW - r.ago;
      await store.put({ id: 'demo-' + (i++), url: r.url, host: new URL(r.url).host, title: r.title,
        content: r.content || '', excerpt: '', timestamp: t, lastAccessed: t, contentLess: !!r.contentLess,
        ...(r.autoClosed ? { autoClosed: true } : {}) });
      if (r.revisits) await self.kept.signalstore.save(signalDeps, { dwell: {}, revisits: { [r.url]: r.revisits }, lastActiveAt: { [r.url]: t } }, [r.url]);
    }
    await store.put({ id: 'demo-bank', url: 'https://www.chase.com/', host: 'www.chase.com', title: 'Mybank — account overview',
      content: '', excerpt: '', timestamp: NOW - 50 * 3600e3, lastAccessed: NOW - 50 * 3600e3, contentLess: true });
    search.buildFrom(await store.getAll());
    await chrome.storage.local.set({
      autoEnabled: true,
      [LN.LEGACY_THEME_KEY]: THEME,
      boardConfig: { panels: [
        { id: LN.LEGACY_RECALL_PANEL_ID, type: LN.LEGACY_RECALL_PANEL_TYPE, col: 0 },
        { id: 'snooze-1', type: 'snooze', col: 1 },
        { id: 'rss-1', type: 'rss', col: 2, config: { url: RSS_URL, host: 'theverge.com' } },
      ], minimalMode: false },
      ['panel:rss:' + RSS_URL]: { value: RSS_ITEMS, fetchedAt: Date.now() },
    });
  }, { REC, NOW, THEME, RSS_URL, RSS_ITEMS, LN: { ...LN } });

  // localStorage mirror of the theme (theme-preinit reads it pre-paint).
  const boot = await ctx.newPage();
  await boot.goto(X('popup/popup.html'));
  await boot.evaluate(([k, t]) => localStorage.setItem(k, t), [LN.LEGACY_THEME_KEY, THEME]);
  await boot.close();

  const shot = (name) => path.join(RAW, `${name}-${THEME}.png`);

  // Before any snoozes, so the let-go list is what shows.
  const pop = await ctx.newPage();
  await pop.setViewportSize({ width: 380, height: 640 });
  await pop.goto(X('popup/popup.html')); await pop.waitForTimeout(1500);
  await pop.locator('#shelf').screenshot({ path: shot('popup') });
  await pop.click('#open-indexed'); await pop.waitForTimeout(800);
  await pop.mouse.move(0, 0); await pop.waitForTimeout(200);
  await pop.locator('#indexed-panel').screenshot({ path: shot('indexed') });
  await pop.close();

  const pg = await ctx.newPage();
  await pg.goto(REC[0].url); await pg.bringToFront(); await pg.waitForTimeout(400);
  await sw.evaluate(() => handleRecall());
  await pg.waitForTimeout(700);
  await pg.keyboard.type('quit google farm', { delay: 30 });
  await pg.waitForTimeout(1500);
  await pg.locator('.panel').first().screenshot({ path: shot('recall') });
  await pg.keyboard.press('Escape'); await pg.waitForTimeout(400);

  await putSnoozes();

  await sw.evaluate(() => openSnoozePicker());
  await pg.waitForTimeout(700);
  await pg.keyboard.press('ArrowDown'); await pg.keyboard.press('ArrowDown');
  await pg.waitForTimeout(300);
  await pg.locator('.panel, .picker, [role="dialog"]').first().screenshot({ path: shot('snooze') });

  await pg.close();
  const nt = await ctx.newPage();
  await nt.goto(X('newtab/newtab.html')); await nt.waitForTimeout(2500);
  await nt.screenshot({ path: shot('board') });
  const fav = await nt.evaluate(() => [document.getElementById('favicon').href, document.title]);
  fs.writeFileSync(shot('fav'), Buffer.from(fav[0].split(',')[1], 'base64'));
  console.log('title', fav[1]);

  console.log('captured', THEME, ID);
  await ctx.close();
})().catch((e) => { console.error(e); process.exit(1); });
