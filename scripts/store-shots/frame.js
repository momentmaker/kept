// Store screenshot harness, step 2 of 2: composes capture.js's raw UI captures into the six
// captioned 1280x800 store screenshots, written straight to docs/store/assets/. Usage: see capture.js.
const { chromium } = require('playwright-core');
const fs = require('fs');
const path = require('path');

const REPO = path.resolve(__dirname, '../..');
const RAW = path.join(__dirname, '.work', 'raw');
const HTML = path.join(__dirname, '.work', 'html');
const OUT = path.join(REPO, 'docs/store/assets');
fs.mkdirSync(HTML, { recursive: true });
const img = (f) => 'file://' + path.join(RAW, f);
const font = (f) => `file://${REPO}/site/fonts/${f}`;

const THEMES = {
  dark: { bg: 'radial-gradient(ellipse at 50% 0%, #2b221c 0%, #17120f 55%, #0e0b09 100%)', ink: '#f2ece3', sub: '#b3a99d', accent: '#e0a06f', chrome: '#1c1714', line: 'rgba(255,240,220,.09)', pill: '#2a231e' },
  star: { bg: 'radial-gradient(ellipse at 60% 0%, #1b1b3a 0%, #0c0c1f 55%, #07070f 100%)', ink: '#efeaff', sub: '#a7a3c4', accent: '#c7b6ff', chrome: '#111124', line: 'rgba(220,215,255,.10)', pill: '#1c1c36' },
};

const css = (t) => `
@font-face{font-family:CG;src:url(${font('cormorant-garamond-400.woff2')})}
@font-face{font-family:CG;font-style:italic;src:url(${font('cormorant-garamond-400-italic.woff2')})}
@font-face{font-family:CG;font-weight:600;src:url(${font('cormorant-garamond-600.woff2')})}
@font-face{font-family:Lato;src:url(${font('lato-400.woff2')})}
@font-face{font-family:Lato;font-weight:700;src:url(${font('lato-700.woff2')})}
*{box-sizing:border-box;margin:0;padding:0}
body{width:1280px;height:800px;overflow:hidden;background:${t.bg};color:${t.ink};font-family:Lato;position:relative}
.eyebrow{font-size:13px;letter-spacing:.24em;text-transform:uppercase;color:${t.accent}}
h1{font-family:CG;font-weight:600;font-size:56px;line-height:1.05;letter-spacing:-.005em}
h1 em{font-weight:400;font-style:italic;color:${t.accent}}
.sub{font-size:18px;line-height:1.5;color:${t.sub}}
.center{position:absolute;left:0;right:0;text-align:center}
.center .eyebrow{margin-bottom:16px}.center .sub{margin-top:14px}
.left{position:absolute;left:80px;width:440px}
.left .eyebrow{margin-bottom:18px}.left .sub{margin-top:18px}
.ui{display:block;border-radius:14px;box-shadow:0 30px 80px rgba(0,0,0,.55),0 0 0 1px ${t.line}}
.toolbar{position:absolute;left:0;right:0;top:0;height:46px;background:${t.chrome};border-bottom:1px solid ${t.line};display:flex;align-items:center;padding:0 16px;gap:14px;color:${t.sub};font-size:13px}
.url{position:absolute;left:358px;width:560px;top:9px;height:28px;border-radius:14px;background:rgba(255,255,255,.05);border:1px solid ${t.line};display:flex;align-items:center;padding-left:14px;font-size:14px;color:${t.sub}}
.tbicon{position:absolute;right:14px;top:8px;width:30px;height:30px;border-radius:8px;border:1.5px solid ${t.accent};display:flex;align-items:center;justify-content:center;background:rgba(255,255,255,.04)}
.tbicon img{width:20px;height:20px}
.tbdummy{position:absolute;right:54px;top:12px;width:22px;height:22px;border-radius:6px;background:rgba(255,255,255,.07)}
.stars i{position:absolute;width:2px;height:2px;border-radius:50%;background:#fff}
`;

const toolbar = (url) => `<div class="toolbar"><span>‹</span><span>›</span><span>⟳</span></div>
<div class="url">${url}</div><div class="tbdummy"></div><div class="tbicon"><img src="file://${REPO}/extension/icons/icon48.png"></div>`;

function stars(n) {
  let s = '', seed = 7;
  const rnd = () => ((seed = (seed * 9301 + 49297) % 233280) / 233280);
  for (let i = 0; i < n; i++) s += `<i style="left:${(rnd() * 1280) | 0}px;top:${(rnd() * 800) | 0}px;opacity:${(0.15 + rnd() * 0.45).toFixed(2)}"></i>`;
  return `<div class="stars">${s}</div>`;
}

const SHOTS = {
  'screenshot-1-recall': ['dark', () => `
    <div class="center" style="top:74px"><div class="eyebrow">Recall by content</div>
      <h1>Find any page by <em>what it said.</em></h1>
      <p class="sub">Closed a tab last week? Search your let-go pages by a phrase from the text — not just the title.</p></div>
    <img class="ui" src="${img('recall-dark.png')}" style="position:absolute;left:319px;top:262px;width:642px">`],

  'screenshot-2-board': ['dark', () => `
    <div class="center" style="top:52px"><div class="eyebrow">Your new tab</div>
      <h1>A calm place <em>to begin.</em></h1>
      <p class="sub">Your recall shelf, plus the panels you choose — snooze, feeds, top sites — and nothing you don't.</p></div>
    <div class="ui" style="position:absolute;left:236px;top:232px;width:808px;height:532px;overflow:hidden;background:url(${img('board-dark.png')}) no-repeat;background-size:947px 592px;background-position:-70px -26px"></div>`],

  'screenshot-3-letgo': ['dark', () => `
    ${toolbar('longreads.com/2026/11/the-engineer-who-left-google')}
    <div class="left" style="top:236px"><div class="eyebrow">One key</div>
      <h1>Close the tabs you've <em>stopped using.</em></h1>
      <p class="sub">Kept lets idle tabs go for you — with an instant undo, and every page stays findable. Nothing important is lost.</p></div>
    <img class="ui" src="${img('popup-dark.png')}" style="position:absolute;right:62px;top:58px;width:340px">`],

  'screenshot-4-snooze': ['dark', () => `
    <div class="center" style="top:82px"><div class="eyebrow">Not now</div>
      <h1>Send a tab away — <em>it comes back.</em></h1>
      <p class="sub">Until tonight, the weekend, or when you're back at your desk. A guaranteed return.</p></div>
    <img class="ui" src="${img('snooze-dark.png')}" style="position:absolute;left:449px;top:268px;width:382px">`],

  'screenshot-5-privacy': ['star', () => `
    ${stars(70)}${toolbar('longreads.com/2026/11/the-engineer-who-left-google')}
    <div class="left" style="top:246px"><div class="eyebrow">100% local</div>
      <h1>Everything stays on <em>your device.</em></h1>
      <p class="sub">See exactly what Kept has stored, in plain text. Forget any page — or block a whole site — in a click. Sensitive sites are never read.</p></div>
    <div class="ui" style="position:absolute;right:62px;top:58px;width:340px;height:574px;overflow:hidden;background:url(${img('indexed-star.png')}) no-repeat top left/340px auto"></div>`],

  'screenshot-6-livingmark': ['dark', (t) => {
    const tab = (color, label, active) => `<div style="flex:1;display:flex;align-items:center;gap:10px;padding:0 18px;height:42px;border-radius:10px 10px 0 0;${active ? `background:${t.pill};color:${t.ink}` : `color:${t.sub}`};font-size:13.5px;white-space:nowrap;overflow:hidden">
      ${color.startsWith('file') ? `<img src="${color}" style="width:16px;height:16px">` : `<span style="width:15px;height:15px;border-radius:4px;background:${color}"></span>`}${label}</div>`;
    return `
    <div class="center" style="top:66px"><div class="eyebrow">Ambient</div>
      <h1>Your tabs, <em>breathing.</em></h1>
      <p class="sub" style="max-width:760px;margin-left:auto;margin-right:auto">Kept's own tab icon is a calm barometer of what's coming back — a soft pulse, never a red badge.</p></div>
    <div style="position:absolute;left:200px;width:880px;top:268px;height:56px;border-radius:14px;background:#120e0b;border:1px solid ${t.line};display:flex;align-items:flex-end;padding:0 8px;gap:6px">
      ${tab('#5b7a99', 'Postgres index-only scans')}${tab('#6e7681', 'GitHub · pull requests')}${tab(img('fav-dark.png'), 'Kept · the day’s open', true)}${tab('#c84a3a', 'Calendar')}</div>
    <div style="position:absolute;left:340px;top:380px;width:160px;height:160px;border-radius:30px;box-shadow:0 0 90px rgba(224,160,111,.16),0 24px 60px rgba(0,0,0,.6)"><img src="${img('fav-dark.png')}" style="width:160px;height:160px;display:block"></div>
    <div style="position:absolute;left:560px;top:384px;width:440px">
      <span style="display:inline-block;font-size:13px;color:${t.accent};border:1px solid ${t.accent};border-radius:12px;padding:3px 11px;opacity:.9">back now</span>
      <h2 style="font-family:CG;font-weight:600;font-size:32px;margin:12px 0 8px">A soft amber dot, not an alert.</h2>
      <p style="font-size:15px;line-height:1.55;color:${t.sub}">When snoozed pages are ready to return, the mark gains a quiet amber dot. No numbers shouting, no notifications. A sky, not a siren.</p></div>`;
  }],
};

(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROME || chromium.executablePath(), headless: true, args: ['--allow-file-access-from-files'] });
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1 });
  for (const [name, [theme, body]] of Object.entries(SHOTS)) {
    const t = THEMES[theme];
    const html = `<!doctype html><html><head><meta charset="utf-8"><style>${css(t)}</style></head><body>${body(t)}</body></html>`;
    const file = path.join(HTML, name + '.html');
    fs.writeFileSync(file, html);
    await page.goto('file://' + file);
    await page.evaluate(() => document.fonts.ready);
    await page.waitForTimeout(300);
    await page.screenshot({ path: path.join(OUT, name + '.png') });
    console.log('framed', name);
  }
  await browser.close();
})().catch((e) => { console.error(e); process.exit(1); });
