#!/usr/bin/env node
// github-butler social: makes the images for announcing a repository on LinkedIn (or any feed that takes
// 4:5 images), and previews how the post will look in the feed before it is posted.
//
//   node social.mjs slides <spec.json> [--out <folder>] [--no-pdf]
//   node social.mjs preview --post <post.txt> --slides <folder> [--out <folder>] [--name "Full Name"] [--headline "text"]
//
// slides   Renders every slide in the spec as a 1080 x 1350 PNG (1-<name>.png, 2-<name>.png ...) and, unless
//          --no-pdf, carousel.pdf with one slide per page. LinkedIn shows an uploaded PDF as a swipeable
//          document carousel and several images as a grid (from LinkedIn's help; not tested here).
//          It prints a note when a slide's text overlaps its picture or runs into the footer.
// preview  Draws a stand-in of a feed post around the real text and the first slide: the folded feed view
//          ("…more" after about 3 lines), the expanded text, and the phone view. The text and slides are real;
//          the frame is drawn, approximates LinkedIn's feed as of 2026-12-12 and was not measured against it.
//          Both commands exit 1 when they print a note, 2 for bad usage.
//
// Spec (JSON; image paths are relative to the spec file):
//   { "footer": "name · github.com/owner/name",
//     "theme": { "background", "panel", "border", "heading", "text", "muted", "accent", "label", "stripes": [colours],
//                "sans": "font stack", "mono": "font stack" },
//     "slides": [ { "name": "cover", "layout": "hero|screens|code|steps|cta", "label": "...",
//                   "title": "See it *before* you push it.", "sub": "...",
//                   "image": "path" | "images": ["desktop.png", "phone.png"], "imageWidth": 780,
//                   "code": "lines", "codeNote": "...", "steps": [["Title", "detail"]], "url": "...", "credit": "..." } ] }
//   *text* in a title is drawn in the accent colour. Text fields are plain text (HTML is escaped). Theme
//   values are raw CSS (colours and font stacks); "<" is removed from them.
//
// Nothing is sent anywhere: the pages are built and captured locally with Chrome, Chromium or Edge.
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { findBrowser, fontSetup, launch, pngSize, WINDOWS_FONTS } from './preview.mjs';

export const SIZE = { width: 1080, height: 1350 };
export const DEFAULT_THEME = {
  background: '#0d1117', panel: '#161b22', border: '#30363d', heading: '#f0f6fc', text: '#c9d1d9', muted: '#8b949e',
  accent: '#4493f8', label: '#4493f8', stripes: [],
  sans: '"Segoe UI", -apple-system, BlinkMacSystemFont, "Noto Sans", Helvetica, Arial, sans-serif',
  mono: 'ui-monospace, Consolas, Menlo, "DejaVu Sans Mono", monospace',
};
const LAYOUTS = ['hero', 'screens', 'code', 'steps', 'cta'];

export const esc = (text) => String(text ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
// Escapes, then turns *text* into the accent colour.
export const emphasis = (text) => esc(text).replace(/\*([^*]+)\*/g, '<em>$1</em>');

export function loadSpec(file) {
  const spec = JSON.parse(fs.readFileSync(file, 'utf8'));
  const base = path.dirname(path.resolve(file));
  if (!Array.isArray(spec.slides) || !spec.slides.length) throw new Error('The spec needs a "slides" list.');
  const theme = { ...DEFAULT_THEME, ...(spec.theme || {}) };
  for (const [key, value] of Object.entries(theme)) theme[key] = Array.isArray(value) ? value.map((item) => String(item).replace(/[<>{};]/g, '')) : String(value).replace(/[<>{}]/g, '');
  const images = [];
  const image = (rel) => {
    const full = path.resolve(base, rel);
    if (!fs.existsSync(full)) throw new Error(`Image not found: ${rel} (looked for ${full})`);
    images.push(full);
    return `/img/${images.length - 1}${path.extname(full).toLowerCase() || '.bin'}`;
  };
  const slides = spec.slides.map((slide, index) => {
    const layout = slide.layout || 'hero';
    if (!LAYOUTS.includes(layout)) throw new Error(`Slide ${index + 1}: layout is one of ${LAYOUTS.join(', ')}.`);
    return {
      ...slide, layout, name: String(slide.name || `slide-${index + 1}`).replace(/[^\w-]+/g, '-'),
      src: slide.image ? image(slide.image) : '', srcs: (slide.images || []).map(image),
    };
  });
  return { footer: spec.footer || '', theme, slides, images };
}

function css(t) {
  const stripes = t.stripes.length ? t.stripes.map((colour, i) => `${colour} ${i * 10}px ${i * 10 + 7}px,transparent ${i * 10 + 7}px ${i * 10 + 10}px`).join(',') : '';
  return `html,body{margin:0;background:${t.background}}
.c{width:${SIZE.width}px;height:${SIZE.height}px;box-sizing:border-box;padding:84px 80px 0;position:relative;overflow:hidden;background:${t.background};color:${t.text};font-family:${t.sans};page-break-after:always;break-after:page}
.label{font:700 24px/1 ${t.mono};letter-spacing:.16em;text-transform:uppercase;color:${t.label};margin:0 0 26px}
h1{font:700 66px/1.12 ${t.sans};color:${t.heading};margin:0 0 26px;letter-spacing:-1px}h1 em{font-style:normal;color:${t.accent}}
p.sub{font-size:30px;line-height:1.45;margin:0;max-width:900px}
.stripes{position:absolute;left:0;right:0;bottom:96px;height:${t.stripes.length * 10 - 3}px;background:linear-gradient(${stripes})}
.foot{position:absolute;left:80px;right:80px;bottom:34px;font:700 22px/1 ${t.mono};letter-spacing:.08em;color:${t.text};display:flex;justify-content:space-between}.foot b{color:${t.heading}}.foot .n{color:${t.accent}}
${t.stripes.length ? '' : `.foot{border-top:1px solid ${t.border};padding-top:24px}`}
.panel{background:${t.panel};border:1px solid ${t.border};border-radius:18px}
.code{position:absolute;left:80px;right:80px;top:600px;padding:34px 36px;font:400 24px/1.75 ${t.mono};white-space:pre;overflow:hidden}.code .hi{color:${t.accent}}
.steps{position:absolute;left:80px;right:80px;top:470px;display:flex;flex-direction:column;gap:16px;font-size:30px;color:${t.heading}}
.step{display:flex;align-items:center;gap:24px;padding:16px 28px}.step i{width:18px;height:48px;border-radius:4px;flex:none}.step span{color:${t.text};font-size:24px;margin-left:auto;text-align:right}
.note{position:absolute;left:80px;font-size:20px;color:${t.muted};margin:0}
.cta-url{position:absolute;left:0;right:0;top:980px;text-align:center;font:700 34px/1.3 ${t.mono};color:${t.heading};margin:0}`;
// Font stacks contain double quotes, so they only ever go into the <style> block, never into a style="..." attribute.
}

function footer(spec, number) {
  const [first, ...rest] = spec.footer.split(' · ');
  const text = spec.footer ? `<span><b>${esc(first)}</b>${rest.length ? ' · ' + esc(rest.join(' · ')) : ''}</span>` : '<span></span>';
  return `${spec.theme.stripes.length ? '<div class="stripes"></div>' : ''}<div class="foot">${text}<span class="n">${number} / ${spec.slides.length}</span></div>`;
}

export function slideHtml(spec, slide, index) {
  const t = spec.theme;
  const head = `${slide.label ? `<p class="label">${esc(slide.label)}</p>` : ''}<h1>${emphasis(slide.title)}</h1>${slide.sub ? `<p class="sub">${esc(slide.sub)}</p>` : ''}`;
  let body = '';
  if (slide.layout === 'hero' && slide.src) body = `<img src="${slide.src}" alt="" style="position:absolute;left:50%;transform:translateX(-50%);bottom:${t.stripes.length ? 133 : 110}px;width:${Number(slide.imageWidth) || 780}px">`;
  if (slide.layout === 'screens') {
    const [wide, phone] = slide.srcs;
    if (wide) body += `<div style="position:absolute;left:80px;top:520px;width:${phone ? 700 : 920}px;height:640px;overflow:hidden;border-radius:14px;border:1px solid ${t.border}"><img src="${wide}" alt="" style="width:100%;display:block"></div>`;
    if (phone) body += `<div style="position:absolute;right:80px;top:470px;width:300px;height:700px;overflow:hidden;border-radius:30px;border:1px solid ${t.border};box-shadow:0 0 0 9px ${t.panel},0 0 0 10px ${t.border}"><img src="${phone}" alt="" style="width:300px;display:block"></div>`;
  }
  if (slide.layout === 'code') {
    const lines = esc(slide.code || '').split('\n').map((line) => (/^(ERROR|FAIL|CASE|MISSING|ANCHOR)\b/.test(line) ? line.replace(/^(\S+)/, '<span class="hi">$1</span>') : line)).join('\n');
    body = `<div class="panel code">${lines}</div>${slide.codeNote ? `<p class="note" style="top:1135px">${esc(slide.codeNote)}</p>` : ''}`;
  }
  if (slide.layout === 'steps') {
    const colours = t.stripes.length ? t.stripes : [t.accent];
    body = `<div class="steps">${(slide.steps || []).map(([title, detail], i) => `<div class="panel step"><i style="background:${colours[i % colours.length]}"></i><b>${esc(title)}</b><span>${esc(detail || '')}</span></div>`).join('')}</div>`;
  }
  if (slide.layout === 'cta') {
    body = `${slide.src ? `<img src="${slide.src}" alt="" style="position:absolute;left:50%;transform:translateX(-50%);top:560px;width:${Number(slide.imageWidth) || 360}px;border-radius:64px">` : ''}
${slide.url ? `<p class="cta-url">${esc(slide.url)}</p>` : ''}
${slide.credit ? `<p style="position:absolute;left:0;right:0;top:1040px;text-align:center;font-size:26px;margin:0">${esc(slide.credit)}</p>` : ''}`;
  }
  return `<div class="c">${head}${body}${footer(spec, index + 1)}</div>`;
}

export const pageHtml = (spec, inner, extra = '') => `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>@page{size:${SIZE.width}px ${SIZE.height}px;margin:0}${css(spec.theme)}${extra}</style></head><body>${inner}</body></html>`;

// ---------- the feed preview ----------
// The folded feed text: the first paragraphs, cut at a word near the limit, as the feed does before "…more".
// The folded feed text: LinkedIn shows about 3 lines (or about 210 characters on desktop, 150 on a phone),
// then "…more". Blank lines between paragraphs count as lines.
export function foldText(text, limit, maxLines = 3) {
  const flat = text.trim();
  const lines = flat.split('\n');
  let cut = lines.length > maxLines ? lines.slice(0, maxLines).join('\n').trimEnd() : flat;
  if (cut.length > limit) {
    const room = cut.slice(0, limit + 1);
    cut = /\s/.test(room[limit] || '') ? room.slice(0, limit) : room.slice(0, limit).replace(/\s+\S*$/, '');
  }
  if (cut.length >= flat.length) return { body: flat, folded: false };
  // A list marker or a lone number left at the end reads badly before "…more".
  cut = cut.replace(/\n\s*(\d+\.|[-*•])?\s*$/, '').trimEnd();
  return { body: cut, folded: true };
}
export function feedHtml({ text, slide, count, name, headline, view, fonts = { css: '', stack: '"Segoe UI",-apple-system,BlinkMacSystemFont,Roboto,Helvetica,Arial,sans-serif' } }) {
  const initials = name.split(/\s+/).filter(Boolean).map((part) => part[0]).slice(0, 2).join('').toUpperCase() || '?';
  const fold = view.expanded ? { body: text.trim(), folded: false } : foldText(text, view.mobile ? 150 : 210);
  const linked = esc(fold.body).replace(/(https?:\/\/\S+?)([.,;:!?)\]]*)(?=\s|$)/g, '<a>$1</a>$2');
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>${fonts.css}
html,body{margin:0;background:#f4f2ee;font-family:${fonts.stack};color:rgba(0,0,0,.9)}*{box-sizing:border-box}
.stand{font-size:12px;color:#666;padding:8px ${view.mobile ? 12 : 24}px}
.wrap{display:flex;justify-content:center;padding:${view.mobile ? '0' : '8px 0 24px'}}
.card{width:${view.mobile ? '100%' : '555px'};background:#fff;border-radius:${view.mobile ? 0 : 8}px;box-shadow:0 0 0 1px rgba(140,140,140,.2)}
.head{display:flex;gap:8px;padding:12px 16px 0}.av{width:48px;height:48px;border-radius:50%;background:#2b1d14;color:#f4e6c9;display:flex;align-items:center;justify-content:center;font-weight:600;font-size:18px;flex:none}
.who b{display:block;font-size:14px;font-weight:600}.who span{display:block;font-size:12px;color:rgba(0,0,0,.6);line-height:16px}
.text{padding:8px 16px 4px;font-size:14px;line-height:20px;white-space:pre-wrap;overflow-wrap:anywhere}.text a{color:#0a66c2;font-weight:600}.more{color:rgba(0,0,0,.6)}
.doc{margin-top:8px;position:relative}.doc img{width:100%;display:block}
.bar{position:absolute;left:0;right:0;top:0;padding:8px 12px;font-size:13px;color:#fff;background:linear-gradient(rgba(0,0,0,.55),transparent);display:flex;justify-content:flex-end}
.arrow{position:absolute;top:50%;right:8px;width:40px;height:40px;border-radius:50%;background:rgba(0,0,0,.6);color:#fff;display:flex;align-items:center;justify-content:center;font-size:22px;transform:translateY(-50%)}
.react{padding:8px 16px;font-size:12px;color:rgba(0,0,0,.6);border-bottom:1px solid #e8e8e8}
.acts{display:flex;justify-content:space-around;padding:4px 8px}.acts span{padding:10px 8px;font-size:14px;font-weight:600;color:rgba(0,0,0,.6)}
</style></head><body><div class="stand">Preview by github-butler. The text and the slide are the real ones; the feed around them is a stand-in.</div>
<div class="wrap"><div class="card">
<div class="head"><div class="av">${esc(initials)}</div><div class="who"><b>${esc(name)}</b><span>${esc(headline)}</span><span>now · Public</span></div></div>
<div class="text">${linked}${fold.folded ? '<span class="more">…more</span>' : ''}</div>
${slide ? `<div class="doc"><img src="${slide}" alt=""><div class="bar"><span>1 / ${count}</span></div>${count > 1 ? '<div class="arrow">›</div>' : ''}</div>` : ''}
<div class="react">Be the first to react</div>
<div class="acts"><span>Like</span><span>Comment</span><span>Repost</span><span>Send</span></div>
</div></div></body></html>`;
}

// ---------- capture ----------
const TYPES = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.svg': 'image/svg+xml', '.gif': 'image/gif', '.webp': 'image/webp' };
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function withBrowser(pages, images, work, fonts = fontSetup()) {
  const browser = findBrowser();
  if (!browser) throw new Error('No Chrome, Chromium or Edge was found. Set BROWSER_PATH to the browser program.');
  const server = http.createServer((req, res) => {
    let url = '';
    try { url = decodeURIComponent(req.url.split('?')[0]); } catch { res.writeHead(400); res.end(); return; }
    if (pages.has(url)) { res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }); res.end(pages.get(url)); return; }
    const font = /^\/__preview\/font\/([\w.]+)$/.exec(url);
    const found = /^\/img\/(\d+)\.\w+$/.exec(url);
    const file = font ? (WINDOWS_FONTS[font[1]] && fonts.windows ? path.join(fonts.dir, font[1]) : '') : found && images[Number(found[1])];
    if (!file) { res.writeHead(404); res.end(); return; }
    res.writeHead(200, { 'Content-Type': font ? 'font/ttf' : TYPES[path.extname(file).toLowerCase()] || 'application/octet-stream' });
    fs.createReadStream(file).pipe(res);
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'github-butler-social-'));
  const chrome = launch(browser, profile);
  try {
    const { targetId } = await chrome.send('Target.createTarget', { url: 'about:blank' });
    const { sessionId } = await chrome.send('Target.attachToTarget', { targetId, flatten: true });
    const page = (method, params) => chrome.send(method, params, sessionId);
    const evaluate = async (expression) => (await page('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })).result.value;
    await page('Page.enable');
    const open = async (route) => {
      await page('Page.navigate', { url: origin + route });
      for (let i = 0; i < 150; i++) { await sleep(100); if (await evaluate(`location.pathname === ${JSON.stringify(route)} && document.readyState === 'complete' && [...document.images].every((im) => im.complete)`)) break; }
      return evaluate(`(async () => { try { await document.fonts.ready; } catch (e) {} await Promise.all([...document.images].map((im) => im.decode().catch(() => {})));
        const slide = document.querySelector('.c');
        let clash = '';
        if (slide) {
          const head = [...slide.querySelectorAll('.label,h1,p.sub')].reduce((low, el) => Math.max(low, el.getBoundingClientRect().bottom), 0);
          const foot = (slide.querySelector('.stripes') || slide.querySelector('.foot')).getBoundingClientRect().top;
          const body = [...slide.children].filter((el) => !el.matches('.label,h1,p.sub,.stripes,.foot'));
          const top = body.reduce((high, el) => Math.min(high, el.getBoundingClientRect().top), Infinity);
          const low = body.reduce((deep, el) => Math.max(deep, el.getBoundingClientRect().bottom), 0);
          const inner = [...slide.querySelectorAll('.code, .steps')].some((el) => el.scrollHeight > el.clientHeight + 1);
          if (head > top + 1) clash = 'the title or text runs into the picture below it; shorten the title or sub';
          else if (low > foot + 1 || head > foot) clash = 'something runs into the footer; use fewer lines, steps or a smaller image';
          else if (inner) clash = 'the code or steps are cut off; use fewer lines';
        }
        return { broken: [...document.images].filter((im) => !im.naturalWidth).map((im) => im.getAttribute('src')), clash, width: document.documentElement.scrollWidth, height: Math.ceil(Math.min(document.documentElement.scrollHeight, (document.querySelector('.wrap,.c:last-child') || document.body).getBoundingClientRect().bottom + window.scrollY + 8)), view: document.documentElement.clientWidth }; })()`);
    };
    return await work({ page, open });
  } finally {
    try { await Promise.race([chrome.send('Browser.close'), sleep(3000)]); } catch { /* gone */ }
    await sleep(300);
    if (chrome.child.exitCode === null) chrome.child.kill();
    server.close();
    await sleep(300);
    try { fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch { /* temp folder */ }
  }
}

export async function makeSlides(specFile, outDir, { pdf = true } = {}) {
  const spec = loadSpec(specFile);
  fs.mkdirSync(outDir, { recursive: true });
  const pages = new Map(spec.slides.map((slide, i) => [`/slide/${i}`, pageHtml(spec, slideHtml(spec, slide, i))]));
  pages.set('/all', pageHtml(spec, spec.slides.map((slide, i) => slideHtml(spec, slide, i)).join('')));
  const written = [];
  const notes = [];
  await withBrowser(pages, spec.images, async ({ page, open }) => {
    await page('Emulation.setDeviceMetricsOverride', { width: SIZE.width, height: SIZE.height, deviceScaleFactor: 1, mobile: false });
    for (let i = 0; i < spec.slides.length; i++) {
      const report = await open(`/slide/${i}`);
      for (const src of report.broken) notes.push(`slide ${i + 1}: image did not load: ${src}`);
      if (report.clash) notes.push(`slide ${i + 1}: ${report.clash}`);
      const shot = await page('Page.captureScreenshot', { format: 'png', clip: { x: 0, y: 0, ...SIZE, scale: 1 } });
      const file = path.join(outDir, `${i + 1}-${spec.slides[i].name}.png`);
      fs.writeFileSync(file, Buffer.from(shot.data, 'base64'));
      written.push(file);
    }
    if (pdf) {
      await open('/all');
      const printed = await page('Page.printToPDF', { printBackground: true, preferCSSPageSize: true, marginTop: 0, marginBottom: 0, marginLeft: 0, marginRight: 0 });
      const file = path.join(outDir, 'carousel.pdf');
      fs.writeFileSync(file, Buffer.from(printed.data, 'base64'));
      written.push(file);
    }
  });
  return { written, notes };
}

export async function makePreview({ post, slidesDir, outDir, name, headline }) {
  const text = fs.readFileSync(post, 'utf8');
  const slides = fs.existsSync(slidesDir) ? fs.readdirSync(slidesDir).filter((file) => /^\d+-.*\.png$/i.test(file)).sort((a, b) => parseInt(a, 10) - parseInt(b, 10)) : [];
  const images = slides.length ? [path.join(slidesDir, slides[0])] : [];
  const views = [
    { file: 'feed-desktop.png', width: 1128, mobile: false, expanded: false },
    { file: 'expanded-desktop.png', width: 1128, mobile: false, expanded: true },
    { file: 'feed-phone.png', width: 390, mobile: true, expanded: false },
  ];
  const fonts = fontSetup();
  const pages = new Map(views.map((view) => [`/${view.file}`, feedHtml({ text, slide: images.length ? '/img/0.png' : '', count: slides.length, name, headline, view, fonts })]));
  fs.mkdirSync(outDir, { recursive: true });
  const written = [];
  const notes = [];
  if (!slides.length) notes.push(`no slides (1-name.png ...) found in ${slidesDir}; the preview shows the text only`);
  const numbers = slides.map((file) => parseInt(file, 10));
  if (numbers.some((n, i) => n !== i + 1) || new Set(numbers).size !== numbers.length) notes.push(`the slide numbers in ${slidesDir} are not 1, 2, 3 ... without gaps or repeats (left over from an earlier run?); the count shown may be wrong`);
  if (text.length > 3000) notes.push(`the post is ${text.length} characters; LinkedIn posts are limited to 3,000`);
  await withBrowser(pages, images, async ({ page, open }) => {
    for (const view of views) {
      await page('Emulation.setDeviceMetricsOverride', { width: view.width, height: 900, deviceScaleFactor: 2, mobile: view.mobile });
      const report = await open(`/${view.file}`);
      if (report.width > report.view) notes.push(`${view.file}: the page is ${report.width} px wide in a ${report.view} px window`);
      const shot = await page('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true, clip: { x: 0, y: 0, width: view.width, height: report.height, scale: 1 } });
      const data = Buffer.from(shot.data, 'base64');
      const file = path.join(outDir, view.file);
      fs.writeFileSync(file, data);
      const size = pngSize(data);
      written.push(`${file}  ${size.width} x ${size.height}`);
    }
  });
  return { written, notes };
}

export async function main(argv = process.argv.slice(2)) {
  if (!argv.length || argv.includes('--help') || argv.includes('-h')) {
    console.log(fs.readFileSync(new URL(import.meta.url), 'utf8').split('\n').slice(1).join('\n').split(/\n(?!\/\/)/)[0].split('\n').map((line) => line.replace(/^\/\/ ?/, '')).join('\n'));
    return argv.length ? 0 : 2;
  }
  const args = [...argv];
  const option = (flag, fallback = '') => { const at = args.indexOf(flag); if (at < 0) return fallback; const value = args[at + 1]; if (value === undefined || value.startsWith('--')) throw new Error(`${flag} needs a value.`); args.splice(at, 2); return value; };
  const command = args.shift();
  try {
    if (command === 'slides') {
      const pdf = !args.includes('--no-pdf');
      const out = option('--out');
      const rest = args.filter((arg) => arg !== '--no-pdf');
      const spec = rest[0];
      if (!spec || rest.length !== 1 || spec.startsWith('--')) throw new Error('Usage: node social.mjs slides <spec.json> [--out folder] [--no-pdf]');
      const outDir = out ? path.resolve(out) : fs.mkdtempSync(path.join(os.tmpdir(), 'github-butler-slides-'));
      const result = await makeSlides(spec, outDir, { pdf });
      for (const file of result.written) console.log(`ok   ${file}`);
      for (const line of result.notes) console.log(`note ${line}`);
      return result.notes.length ? 1 : 0;
    }
    if (command === 'preview') {
      const post = option('--post');
      const slidesDir = option('--slides');
      const out = option('--out');
      const name = option('--name', 'Your Name');
      const headline = option('--headline', 'Your headline');
      if (args.length) throw new Error(`Unknown argument: ${args[0]}`);
      if (!post || !slidesDir) throw new Error('Usage: node social.mjs preview --post <post.txt> --slides <folder> [--out folder] [--name "Full Name"] [--headline "text"]');
      const outDir = out ? path.resolve(out) : fs.mkdtempSync(path.join(os.tmpdir(), 'github-butler-feed-'));
      const result = await makePreview({ post: path.resolve(post), slidesDir: path.resolve(slidesDir), outDir, name, headline });
      for (const line of result.written) console.log(`ok   ${line}`);
      for (const line of result.notes) console.log(`note ${line}`);
      console.log('Stand-in: the feed frame approximates LinkedIn as of 2026-12-12 and was not measured; the text and slide are real.');
      return result.notes.length ? 1 : 0;
    }
    throw new Error('The first word is slides or preview (try --help).');
  } catch (error) { console.error(error.message); return 2; }
}

const direct = process.argv[1] && (() => { try { return pathToFileURL(fs.realpathSync(process.argv[1])).href.toLowerCase() === import.meta.url.toLowerCase(); } catch { return false; } })();
if (direct) process.exit(await main());
