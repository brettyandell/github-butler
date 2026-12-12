// Run with: npm test. Offline: nothing here calls GitHub or starts a browser, except the opt-in live
// test at the end (GITHUB_BUTLER_LIVE=1), which needs gh signed in, a browser and the network.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { makeRepo, tempDir, write, node } from './helpers.mjs';
import {
  parseArgs, UsageError, slugFromRemote, findReadme, addAlerts, addTaskBoxes, alertTitlesFrom, contentNotes, ciBadges,
  frontMatter, browserCandidates, browserArgs, fontSetup, repoFacts, languageStats, galleryHtml, pngSize, repoPage, filePage, VIEWS, FIDELITY, isDirectRun,
} from '../skills/github-butler/scripts/preview.mjs';

test('arguments: defaults, lists and mistakes', () => {
  const o = parseArgs(['repo']);
  assert.deepEqual(o.themes, ['dark']);
  assert.deepEqual(o.views, ['desktop', 'phone']);
  assert.equal(o.page, 'auto');
  const both = parseArgs(['repo', 'docs/a.md', '--theme', 'both', '--widths', 'phone', '--topics', 'a, b,,c', '--crop', '900']);
  assert.deepEqual(both.themes, ['dark', 'light']);
  assert.deepEqual(both.views, ['phone']);
  assert.deepEqual(both.files, ['docs/a.md']);
  assert.deepEqual(both.topicList, ['a', 'b', 'c']);
  assert.equal(both.crop, 900);
  assert.throws(() => parseArgs(['repo', '--out']), UsageError, 'an option at the end without its value is refused');
  assert.throws(() => parseArgs(['repo', '--out', '--json']), UsageError);
  assert.throws(() => parseArgs(['repo', '--theme', 'blue']), UsageError);
  assert.throws(() => parseArgs(['repo', '--widths', 'tablet']), UsageError);
  assert.throws(() => parseArgs(['repo', '--slug', 'no-slash']), UsageError);
  assert.throws(() => parseArgs(['repo', '--frobnicate']), UsageError);
  assert.throws(() => parseArgs([]), UsageError);
});

test('slug from the origin remote', () => {
  assert.equal(slugFromRemote('https://github.com/octo/demo.git'), 'octo/demo');
  assert.equal(slugFromRemote('git@github.com:octo/demo.git'), 'octo/demo');
  assert.equal(slugFromRemote('https://github.com/octo/demo'), 'octo/demo');
  assert.equal(slugFromRemote('https://gitlab.com/octo/demo.git'), '');
  assert.equal(slugFromRemote(''), '');
});

test('README precedence: .github, then the top folder, then docs', () => {
  const dir = tempDir('readme');
  write(dir, 'docs/README.md', 'docs');
  assert.equal(findReadme(dir), 'docs/README.md');
  write(dir, 'readme.md', 'top');
  assert.equal(findReadme(dir), 'readme.md');
  write(dir, '.github/README.md', 'github');
  assert.equal(findReadme(dir), '.github/README.md');
});

test('alerts become GitHub alert boxes, with the titles GitHub sends', () => {
  const titles = alertTitlesFrom('<div class="markdown-alert markdown-alert-note" dir="auto"><p class="markdown-alert-title" dir="auto"><svg></svg>Note</p><p>x</p></div>');
  assert.equal(titles.note, '<svg></svg>Note');
  const html = addAlerts('<blockquote>\n<p>[!NOTE]\nRead this.</p>\n</blockquote>\n<blockquote>\n<p>Plain quote</p>\n</blockquote>', titles);
  assert.match(html, /<div class="markdown-alert markdown-alert-note"><p class="markdown-alert-title"><svg><\/svg>Note<\/p><p>Read this.<\/p>/);
  assert.match(html, /<blockquote>\n<p>Plain quote<\/p>/, 'an ordinary quote is left alone');
  const nested = addAlerts('<blockquote>\n<p>[!WARNING]</p>\n<blockquote>\n<p>inner</p>\n</blockquote>\n<p>after</p>\n</blockquote>', {});
  assert.match(nested, /markdown-alert-warning"><p class="markdown-alert-title">Warning<\/p>\n<blockquote>\n<p>inner<\/p>\n<\/blockquote>\n<p>after<\/p>\n<\/div>/);
});

test('task list items get disabled checkboxes', () => {
  const html = addTaskBoxes('<ul>\n<li>[ ] open</li>\n<li>[x] done</li>\n<li><p>[X] para</p></li>\n<li>plain</li>\n</ul>');
  assert.match(html, /<li class="task-list-item"><input type="checkbox" class="task-list-item-checkbox" disabled> open/);
  assert.match(html, /disabled checked> done/);
  assert.match(html, /<li class="task-list-item"><p><input [^>]*checked> para/);
  assert.match(html, /<li>plain<\/li>/);
});

test('notes for what github.com draws but the preview cannot', () => {
  assert.equal(contentNotes('```mermaid\ngraph TD; A-->B;\n```').length, 1);
  assert.match(contentNotes('~~~geojson\n{}\n~~~')[0], /map or 3D/);
  assert.match(contentNotes('The sum $$x^2$$ here')[0], /math/);
  assert.match(contentNotes('Inline $`a+b`$ math')[0], /math/);
  assert.equal(contentNotes('It costs $5 and $10 in total.').length, 0, 'prices are not math');
  assert.equal(contentNotes('```js\nconst x = 1;\n```').length, 0);
});

test('workflow badges: a note, or a labelled stand-in', () => {
  const dir = tempDir('badge');
  write(dir, '.github/workflows/ci.yml', 'name: Build and test\non: push\n');
  const html = '<img src="https://github.com/o/r/actions/workflows/ci.yml/badge.svg" alt="CI">';
  const plain = ciBadges(html, dir, false);
  assert.equal(plain.html, html);
  assert.equal(plain.note, '', 'without the stand-in, the note depends on whether the real badge loads');
  const stand = ciBadges(html, dir, true);
  assert.match(stand.html, /img\.shields\.io\/badge\/Build%20and%20test-passing/);
  assert.match(stand.note, /stand-in/);
  assert.equal(ciBadges('<p>no badge</p>', dir, true).note, '');
});

test('browser discovery covers Windows, macOS and Linux and accepts only files', () => {
  const win = browserCandidates('win32', { PROGRAMFILES: 'D:\\Apps', LOCALAPPDATA: 'D:\\Local' });
  assert.ok(win.includes('D:\\Apps\\Google\\Chrome\\Application\\chrome.exe'));
  assert.ok(win.includes('D:\\Local\\Google\\Chrome\\Application\\chrome.exe'));
  assert.ok(win.some((item) => item.endsWith('msedge.exe')));
  const mac = browserCandidates('darwin', { HOME: '/' + 'Users/x' });
  assert.ok(mac.includes('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'));
  assert.ok(mac.includes('/Applications/Chromium.app/Contents/MacOS/Chromium'));
  const linux = browserCandidates('linux', { PATH: '/opt/bin:/usr/bin' });
  assert.ok(linux.includes('/opt/bin/google-chrome-stable'));
  assert.ok(linux.includes('/snap/bin/chromium'));
  assert.equal(browserCandidates('linux', { BROWSER_PATH: '/x/chrome', PATH: '' })[0], '/x/chrome');
  assert.ok(!browserArgs('p', 'win32', {}).includes('--no-sandbox'));
  assert.ok(browserArgs('p', 'linux', { GITHUB_BUTLER_NO_SANDBOX: '1' }).includes('--no-sandbox'));
  assert.ok(browserArgs('p', 'darwin', { GITHUB_BUTLER_NO_SANDBOX: '1' }).every((arg) => arg !== '--no-sandbox'));
});

test('fonts: Segoe UI served on Windows, honest notes elsewhere', () => {
  const win = fontSetup('win32', { WINDIR: 'C:\\Windows' }, () => true);
  assert.ok(win.windows);
  assert.match(win.css, /GHSegoe/);
  assert.match(win.stack, /^GHSegoe,/);
  const winMissing = fontSetup('win32', { WINDIR: 'C:\\Windows' }, () => false);
  assert.ok(!winMissing.windows);
  assert.match(winMissing.note, /not found/);
  assert.match(fontSetup('darwin', {}, () => false).note, /macOS system font/);
  assert.match(fontSetup('linux', {}, () => false).note, /Linux/);
});

test('repository facts: folders first, code-point order as on GitHub, license, tags, ignored files left out', () => {
  const dir = makeRepo({ 'b.txt': 'b', 'A.md': 'a', 'src/x.mjs': 'export const x = 1;\n'.repeat(20), 'docs/y.js': 'ignored by Languages', LICENSE: 'MIT License\n\nPermission is hereby granted, free of charge, ...\n\nTHE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND', '.gitignore': 'secret/\n', 'secret/s.txt': 's', 'tools/run.sh': 'echo hi\n' });
  const facts = repoFacts(dir, 'octo');
  assert.deepEqual(facts.folders, ['docs', 'src', 'tools']);
  assert.deepEqual(facts.files, ['.gitignore', 'A.md', 'LICENSE', 'b.txt']);
  assert.equal(facts.license, 'MIT license');
  assert.equal(facts.count, 1);
  assert.equal(facts.message, 'First commit');
  assert.deepEqual(facts.languages.map((lang) => lang.name), ['JavaScript', 'Shell']);
  assert.equal(languageStats(dir, ['docs/y.js']).length, 0, 'documentation folders are left out like GitHub Linguist does');
  const short = makeRepo({ LICENSE: 'MIT License\n\nPermission is hereby granted, free of charge, to any person.' });
  assert.equal(repoFacts(short, 'octo').license, 'View license', 'a shortened MIT text is not claimed as MIT');
});

test('pages escape everything they draw and say what is a stand-in', () => {
  const dir = makeRepo({ 'README.md': '# Hi' });
  const facts = repoFacts(dir, 'octo');
  const fonts = fontSetup('linux', {}, () => false);
  const hostile = '</script><script>alert(1)</script><img src=x onerror=alert(1)>';
  for (const view of Object.values(VIEWS)) {
    const page = repoPage('dark', view, 'README.md', '<p>body</p>', fonts, 'octo/demo', facts, { about: hostile, website: hostile, topics: [hostile] });
    assert.ok(!page.includes('<script>alert'), 'no raw script from the About text');
    assert.ok(!page.includes('<img src=x'), 'no raw image from the topics');
    assert.match(page, /stand-in/);
    assert.match(page, /<article class="markdown-body"><p>body<\/p><\/article>/);
  }
  const file = filePage('light', VIEWS.phone, 'docs/guide.md', '<p>x</p>', fonts, 'octo/demo');
  assert.match(file, /<base href="\/docs\/">/, 'relative images resolve from the file\'s folder');
  assert.match(file, /github-markdown-light/);
});

test('gallery uses relative image paths and repeats the fidelity statement', () => {
  const html = galleryHtml({ slug: 'octo/demo', notes: ['README.md: <note>'], created: '2026-12-12 10:00', images: [{ file: 'README.md', page: 'repo', view: 'phone', theme: 'dark', part: 1, parts: 2, name: 'README-repo-phone-part1of2.png', width: 780, height: 9000 }] });
  assert.match(html, /src="README-repo-phone-part1of2\.png"/);
  assert.ok(!/src="[A-Za-z]:|src="\//.test(html), 'no absolute paths');
  assert.ok(html.includes(FIDELITY.standin));
  assert.match(html, /&lt;note&gt;/);
  assert.ok(!/https?:\/\//.test(html.replace(/<p>[^<]*<\/p>/g, '')), 'no external resources');
});

test('PNG size is read from the header', () => {
  const header = Buffer.alloc(24);
  header.writeUInt32BE(0x89504e47, 0);
  header.writeUInt32BE(780, 16);
  header.writeUInt32BE(1688, 20);
  assert.deepEqual(pngSize(header), { width: 780, height: 1688 });
  assert.equal(pngSize(Buffer.from('not a png at all, really not')), null);
});

test('the script runs only when started directly', () => {
  assert.equal(isDirectRun('file:///a.mjs', ''), false);
  const help = node('preview.mjs', ['--help']);
  assert.equal(help.status, 0);
  assert.match(help.stdout, /What is sent where/);
  const usage = node('preview.mjs', []);
  assert.equal(usage.status, 2);
  assert.match(usage.stderr, /Usage: node preview\.mjs/);
  assert.equal(node('preview.mjs', [path.join(tempDir('none'), 'missing')]).status, 2);
});

test('live: GitHub renders, the browser captures, the phone image is exactly 780 px', { skip: process.env.GITHUB_BUTLER_LIVE === '1' ? false : 'set GITHUB_BUTLER_LIVE=1 to run (needs gh signed in, a browser and the network)' }, () => {
  const dir = makeRepo({ 'README.md': '# Live test\n\n> [!TIP]\n> A tip.\n\n- [x] done\n- [ ] open\n\n| a | b |\n|---|---|\n| 1 | 2 |\n', LICENSE: 'MIT License' });
  const out = tempDir('live-out');
  const run = node('preview.mjs', [dir, '--slug', 'octo/live-test', '--out', out, '--json'], { timeout: 120000 });
  assert.equal(run.status, 0, run.stderr + run.stdout);
  const result = JSON.parse(run.stdout.trim().split('\n').pop());
  const phone = result.images.filter((image) => image.view === 'phone');
  assert.ok(phone.length >= 1);
  for (const image of phone) { assert.equal(image.width, 780); assert.equal(image.pageWidth, 390); }
  assert.ok(!result.notes.some((line) => /px wide in a/.test(line)), 'nothing runs off the side');
  assert.ok(fs.existsSync(path.join(out, 'index.html')));
});

test('YAML front matter becomes the table github.com draws, escaped', () => {
  const { body, table } = frontMatter('---\nname: demo\ndescription: "A <b>tool</b>"\nmetadata:\n  author: Jane\n  version: "1.0"\n---\n# Title\n');
  assert.equal(body, '# Title\n');
  assert.match(table, /<th>name<\/th><th>description<\/th><th>metadata<\/th>/);
  assert.match(table, /A &lt;b&gt;tool&lt;\/b&gt;/);
  assert.match(table, /<th>author<\/th><th>version<\/th>/);
  assert.equal(frontMatter('# No front matter').table, '');
});
