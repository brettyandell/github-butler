// Run with: npm test. Offline, except the opt-in live test (GITHUB_BUTLER_LIVE=1), which needs a browser.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { tempDir, write, node, root } from './helpers.mjs';
import { emphasis, loadSpec, slideHtml, pageHtml, feedHtml, foldText, SIZE, DEFAULT_THEME } from '../skills/github-butler/scripts/social.mjs';

const png = Buffer.from('89504e470d0a1a0a0000000d4948445200000001000000010806000000', 'hex');

test('titles: *text* becomes the accent, everything else is escaped', () => {
  assert.equal(emphasis('See it *before* you push'), 'See it <em>before</em> you push');
  assert.equal(emphasis('<script>alert(1)</script> *x*'), '&lt;script&gt;alert(1)&lt;/script&gt; <em>x</em>');
});

test('spec: images resolve from the spec folder, mistakes are reported', () => {
  const dir = tempDir('spec');
  fs.writeFileSync(path.join(dir, 'a.png'), png);
  const file = write(dir, 'slides.json', JSON.stringify({ footer: 'demo · github.com/o/demo', slides: [{ name: 'Cover!', title: 'Hi', image: 'a.png' }] }));
  const spec = loadSpec(file);
  assert.equal(spec.slides[0].layout, 'hero');
  assert.equal(spec.slides[0].name, 'Cover-');
  assert.equal(spec.images[0], path.join(dir, 'a.png'));
  assert.deepEqual(spec.theme.stripes, DEFAULT_THEME.stripes);
  assert.throws(() => loadSpec(write(dir, 'b.json', JSON.stringify({ slides: [{ title: 'x', image: 'missing.png' }] }))), /Image not found/);
  assert.throws(() => loadSpec(write(dir, 'c.json', JSON.stringify({ slides: [{ title: 'x', layout: 'spiral' }] }))), /layout is one of/);
  assert.throws(() => loadSpec(write(dir, 'd.json', JSON.stringify({ slides: [] }))), /slides/);
});

test('slides: every layout renders, hostile text is escaped, the page is 1080 x 1350', () => {
  const dir = tempDir('layouts');
  fs.writeFileSync(path.join(dir, 'a.png'), png);
  const hostile = '</style><script>alert(1)</script><img src=x onerror=alert(1)>';
  const file = write(dir, 's.json', JSON.stringify({ footer: `demo · ${hostile}`, theme: { stripes: ['#111', '#222'] }, slides: [
    { layout: 'hero', title: hostile, sub: hostile, label: hostile, image: 'a.png' },
    { layout: 'screens', title: 't', images: ['a.png', 'a.png'] },
    { layout: 'code', title: 't', code: `ERROR one\nfine ${hostile}`, codeNote: hostile },
    { layout: 'steps', title: 't', steps: [[hostile, hostile], ['Two', 'b']] },
    { layout: 'cta', title: 't', image: 'a.png', url: hostile, credit: hostile },
  ] }));
  const spec = loadSpec(file);
  const all = spec.slides.map((slide, i) => slideHtml(spec, slide, i)).join('');
  assert.ok(!all.includes('<script>') && !all.includes('<img src=x'), 'no raw script or image from the spec text');
  assert.match(all, /<span class="hi">ERROR<\/span> one/);
  assert.match(all, /5 \/ 5/);
  assert.match(pageHtml(spec, all), new RegExp(`@page\\{size:${SIZE.width}px ${SIZE.height}px`));
});

test('feed: folds the text, links URLs, escapes, and says it is a stand-in', () => {
  assert.deepEqual(foldText('short', 210), { body: 'short', folded: false });
  const long = 'word '.repeat(100);
  const fold = foldText(long, 50);
  assert.ok(fold.folded && fold.body.length <= 50 && !fold.body.endsWith(' wor'));
  const html = feedHtml({ text: 'Hi <b>there</b>\n\nhttps://github.com/o/r', slide: '/img/0.png', count: 5, name: 'Jane Q Example', headline: 'Dev', view: { mobile: true, expanded: true } });
  assert.match(html, /&lt;b&gt;there/);
  assert.match(html, /<a>https:\/\/github\.com\/o\/r<\/a>/);
  assert.match(html, /<div class="av">JQ<\/div>/);
  assert.match(html, /1 \/ 5/);
  assert.match(html, /stand-in/);
  assert.match(html, /name="viewport"/, 'without a viewport tag a phone emulation lays out at 980 px');
});

test('command line: help, usage errors', () => {
  const help = node('social.mjs', ['--help']);
  assert.equal(help.status, 0);
  assert.match(help.stdout, /LinkedIn/);
  assert.equal(node('social.mjs', ['spin']).status, 2);
  assert.equal(node('social.mjs', ['slides']).status, 2);
  assert.equal(node('social.mjs', ['preview', '--post']).status, 2);
});

test('the shipped example and the repository spec load', () => {
  const spec = loadSpec(path.join(root, 'docs', 'social', 'github-butler.json'));
  assert.equal(spec.slides.length, 5);
  const example = JSON.parse(fs.readFileSync(path.join(root, 'skills', 'github-butler', 'assets', 'social-example.json'), 'utf8'));
  assert.equal(example.slides.length, 5);
});

test('live: slides, PDF and feed preview render with a browser', { skip: process.env.GITHUB_BUTLER_LIVE === '1' ? false : 'set GITHUB_BUTLER_LIVE=1 to run (needs Chrome, Chromium or Edge)' }, () => {
  const out = tempDir('social-out');
  const slides = node('social.mjs', ['slides', path.join(root, 'docs', 'social', 'github-butler.json'), '--out', out], { timeout: 120000 });
  assert.equal(slides.status, 0, slides.stdout + slides.stderr);
  for (const name of ['1-cover.png', '5-get-it.png', 'carousel.pdf']) assert.ok(fs.existsSync(path.join(out, name)), name);
  const first = fs.readFileSync(path.join(out, '1-cover.png'));
  assert.deepEqual([first.readUInt32BE(16), first.readUInt32BE(20)], [1080, 1350]);
  const pdf = fs.readFileSync(path.join(out, 'carousel.pdf'), 'latin1');
  assert.equal((pdf.match(/\/Type\s*\/Page[^s]/g) || []).length, 5);
  write(out, 'post.txt', 'A post.\n\nhttps://github.com/o/r\n');
  const preview = node('social.mjs', ['preview', '--post', path.join(out, 'post.txt'), '--slides', out, '--out', path.join(out, 'preview'), '--name', 'Jane Example'], { timeout: 120000 });
  assert.equal(preview.status, 0, preview.stdout + preview.stderr);
  assert.ok(!/px wide in a/.test(preview.stdout), 'nothing runs off the side');
  const phone = fs.readFileSync(path.join(out, 'preview', 'feed-phone.png'));
  assert.equal(phone.readUInt32BE(16), 780);
});

test('feed fold: about 3 lines, no dangling list marker, links keep their trailing punctuation outside', () => {
  const fold = foldText('First line.\n\nSecond paragraph.\n\n1. one\n2. two', 210);
  assert.deepEqual(fold, { body: 'First line.\n\nSecond paragraph.', folded: true });
  const listEnd = foldText('Intro\n1.\nmore text here', 210, 2);
  assert.equal(listEnd.body, 'Intro');
  assert.equal(foldText('one two three', 7).body, 'one two', 'a cut on a word boundary keeps the last whole word');
  const html = feedHtml({ text: 'See https://github.com/o/r. Thanks', slide: '', count: 0, name: 'A B', headline: '', view: { mobile: false, expanded: true } });
  assert.match(html, /<a>https:\/\/github\.com\/o\/r<\/a>\. Thanks/);
});

test('command line: preview refuses unknown options', () => {
  const dir = tempDir('prev');
  const post = write(dir, 'post.txt', 'x');
  const run = node('social.mjs', ['preview', '--post', post, '--slides', dir, '--slide', 'x']);
  assert.equal(run.status, 2);
  assert.match(run.stderr, /Unknown argument|needs a value/);
});

test('slides: font stacks never go into a style attribute (their quotes would end it)', () => {
  const dir = tempDir('quotes');
  fs.writeFileSync(path.join(dir, 'a.png'), png);
  const spec = loadSpec(write(dir, 's.json', JSON.stringify({ theme: { mono: '"DejaVu Sans Mono", Consolas, monospace', sans: '"DejaVu Sans", Verdana' }, slides: [{ layout: 'cta', title: 't', image: 'a.png', url: 'github.com/o/r', credit: 'Me' }] })));
  const html = slideHtml(spec, spec.slides[0], 0);
  for (const found of html.matchAll(/style="([^"]*)"/g)) assert.ok(!/DejaVu|Consolas|Verdana/.test(found[1]), found[1]);
  assert.match(html, /<p class="cta-url">github\.com\/o\/r<\/p>/);
});
