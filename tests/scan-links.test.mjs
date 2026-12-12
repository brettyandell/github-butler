// Run with: npm test. Offline, except the opt-in live anchor check (GITHUB_BUTLER_LIVE=1).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { spawnSync } from 'node:child_process';
import { makeRepo, tempDir, write, git, node, planted, root } from './helpers.mjs';
import { scanRepo, scanText, loadConfig, globToRegExp, pngChunks, BUILTIN, decodeText } from '../skills/github-butler/scripts/scan.mjs';
import { anchorsOf, slug, headingText, linksOf, checkRepo } from '../skills/github-butler/scripts/links.mjs';

const rules = (result) => result.findings.map((item) => `${item.severity}:${item.rule}:${item.file}`);

function pngWith(extraChunk) {
  const chunk = (type, data) => { const out = Buffer.alloc(12 + data.length); out.writeUInt32BE(data.length, 0); out.write(type, 4, 'latin1'); data.copy(out, 8); return out; };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(1, 0); ihdr.writeUInt32BE(1, 4); ihdr[8] = 8; ihdr[9] = 0;
  const parts = [Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr)];
  if (extraChunk) parts.push(chunk(extraChunk, Buffer.from('Author\0someone')));
  parts.push(chunk('IDAT', zlib.deflateSync(Buffer.from([0, 0]))), chunk('IEND', Buffer.alloc(0)));
  return Buffer.concat(parts);
}

test('scan: finds secrets, AI credits, home paths, emails, instruction files, exec bits and history', () => {
  const dir = makeRepo({
    'docs/notes.md': `Path ${planted.windowsHome} and ${planted.unixHome}\n${planted.trailer}\nkey ${planted.token}\nmail ${planted.personalEmail}\n`,
    'docs/CLAUDE.md': 'x',
    'run.sh': 'echo hi\n',
    'ok.md': 'Placeholders are fine: C:\\Users\\<name>\\x and /home/<you>/x and owner@users.noreply.github.com\n',
  }, { message: `First commit\n\n${planted.trailer}` });
  const result = scanRepo(dir, loadConfig([]));
  const found = rules(result);
  for (const want of ['error:local-path:docs/notes.md', 'error:ai-credit:docs/notes.md', 'error:secret:docs/notes.md', 'warn:email:docs/notes.md', 'error:file-name:docs/CLAUDE.md', 'error:exec-bit:run.sh']) assert.ok(found.includes(want), `${want} in ${found.join(', ')}`);
  assert.ok(found.some((item) => /^error:ai-credit:commit /.test(item)), 'the commit message is scanned');
  assert.ok(!found.some((item) => item.endsWith(':ok.md')), 'placeholders and noreply addresses pass');
  const secret = result.findings.find((item) => item.rule === 'secret');
  assert.ok(!secret.match.includes('A'.repeat(20)), 'a secret is not printed in full');
});

test('scan: private patterns, expected identity, allow rules and inline code', () => {
  const dir = makeRepo({ 'README.md': 'Made on MyPC by Real Name.\n', 'docs/how.md': `Remove trailers such as \`${planted.trailer}\` from commits.\n`, 'docs/allow.md': `${planted.trailer} <!-- butler-scan: allow ai-credit -->\n` }, { name: 'someone', email: 'someone@example.org' });
  const cfgDir = tempDir('cfg');
  const cfg = write(cfgDir, 'private.json', JSON.stringify({ patterns: [{ id: 'owner-private', pattern: 'MyPC|Real Name', private: true }], expectAuthor: 'owner <owner@users.noreply.github.com>' }));
  const result = scanRepo(dir, loadConfig([cfg]));
  const priv = result.findings.filter((item) => item.rule === 'owner-private');
  assert.equal(priv.length, 1);
  assert.equal(priv[0].match, '(private pattern)', 'private text is not echoed back');
  assert.ok(result.findings.some((item) => item.rule === 'identity' && item.severity === 'error'));
  assert.ok(!result.findings.some((item) => item.file === 'docs/how.md'), 'a credit phrase inside inline code in Markdown is discussion, not credit');
  assert.ok(!result.findings.some((item) => item.file === 'docs/allow.md'), 'the inline allow marker works');
  const allowCfg = loadConfig([write(cfgDir, 'allow.json', JSON.stringify({ allow: [{ rule: 'owner-private', path: '*.md' }], patterns: [{ id: 'owner-private', pattern: 'MyPC' }] }))]);
  assert.equal(scanText('README.md', 'MyPC', allowCfg).length, 0);
  assert.equal(scanText('src/a.txt', 'MyPC', allowCfg).length, 1);
});

test('scan: names, globs, PNG metadata, leftovers', () => {
  const cfg = loadConfig([write(tempDir('names'), 'n.json', JSON.stringify({ names: [{ wrong: 'AcmeWidget', right: 'acme-widget' }] }))]);
  assert.equal(scanText('a.md', 'Install AcmeWidget now', cfg)[0].rule, 'name');
  assert.ok(globToRegExp('docs/**').test('docs/a/b.md'));
  assert.ok(globToRegExp('*.md').test('README.md'));
  assert.ok(!globToRegExp('*.md').test('docs/a.md'));
  assert.deepEqual(pngChunks(pngWith('tEXt')), ['IHDR', 'tEXt', 'IDAT', 'IEND']);
  const dir = makeRepo({ 'clean.png': '', 'meta.png': '', 'build.log': 'x' }, { commit: false });
  fs.writeFileSync(path.join(dir, 'clean.png'), pngWith(''));
  fs.writeFileSync(path.join(dir, 'meta.png'), pngWith('tEXt'));
  const found = rules(scanRepo(dir, loadConfig([])));
  assert.ok(found.includes('warn:png-metadata:meta.png'));
  assert.ok(!found.some((item) => item.endsWith(':clean.png')));
  assert.ok(found.includes('error:leftover:build.log'));
});

test('scan: the built-in rules do not flag their own definitions', () => {
  const text = fs.readFileSync(path.join(root, 'skills', 'github-butler', 'scripts', 'scan.mjs'), 'utf8');
  assert.equal(scanText('scan.mjs', text, loadConfig([])).filter((item) => item.severity === 'error').length, 0);
  assert.ok(BUILTIN.length > 10);
});

test('scan: command line exit codes', () => {
  const clean = makeRepo({ 'README.md': '# Clean\n' }, { name: 'o', email: 'o@users.noreply.github.com' });
  assert.equal(node('scan.mjs', [clean]).status, 0);
  const dirty = makeRepo({ 'README.md': planted.token });
  assert.equal(node('scan.mjs', [dirty]).status, 1);
  assert.equal(node('scan.mjs', []).status, 2);
  assert.equal(node('scan.mjs', [clean, '--config']).status, 2);
});

// The ids api.github.com returned for this fixture on 2026-12-12 (mode=markdown, "user-content-" removed).
const FIXTURE = `# Hello World
## Hello World
## Hello World
# What's new? (v1.0)
## \`code\` and **bold** _it_
## Links [inside](x.md) here
## Émoji 🚀 rocket :tada:
## C++ / C# & .NET
## under_score -- dash
### 1. Numbered: item!
## Trailing space
## <img src="a.png"> Image heading
## Ünïcödé Straße
## hello-world
## Setext below
Second level
------------
Top level
=========
## Foo_Bar & Baz's "quote"
`;
const GITHUB_IDS = ['hello-world', 'hello-world-1', 'hello-world-2', 'whats-new-v10', 'code-and-bold-it', 'links-inside-here', 'émoji--rocket-tada', 'c--c--net', 'under_score----dash', '1-numbered-item', 'trailing-space', '-image-heading', 'ünïcödé-straße', 'hello-world-3', 'setext-below', 'second-level', 'top-level', 'foo_bar--bazs-quote'];

test('links: heading ids match what GitHub generated for an awkward fixture', () => {
  assert.deepEqual([...anchorsOf(FIXTURE)], GITHUB_IDS);
  assert.equal(slug(headingText('Install `gh` (v2+)')), 'install-gh-v2');
  assert.ok(anchorsOf('```\n# not a heading\n```\n<a name="custom"></a>').has('custom'));
  assert.ok(!anchorsOf('```\n# not a heading\n```').has('not-a-heading'));
});

test('links: finds every kind of relative link outside code', () => {
  const found = linksOf('[a](docs/a.md) ![b](img/b.png "t") [c](<with space.md>)\n[ref]: ../x.md\n<img src="i.png"> <a href="#top">\n`[not](code.md)`\n```\n[no](fence.md)\n```').map((item) => item.url);
  assert.deepEqual(found.sort(), ['#top', '../x.md', 'docs/a.md', 'i.png', 'img/b.png', 'with space.md'].sort());
});

test('links: missing files, wrong case, unpublished targets, outside links and bad anchors', () => {
  const dir = makeRepo({
    'README.md': '# Top\n\n[ok](docs/Guide.md#setup) [root](/docs/Guide.md) [self](#top) [case](docs/guide.md) [gone](docs/none.md) [anchor](docs/Guide.md#nope) [out](../elsewhere.md) [ignored](private/notes.md) [dir](docs/) [web](https://example.com)\n',
    'docs/Guide.md': '# Guide\n\n## Setup\n',
    '.gitignore': 'private/\n',
    'private/notes.md': 'secret',
  });
  const result = checkRepo(dir);
  const kinds = result.problems.map((item) => `${item.kind} ${item.url}`).sort();
  assert.deepEqual(kinds, ['ANCHOR docs/Guide.md#nope', 'CASE docs/guide.md', 'MISSING docs/none.md', 'OUTSIDE ../elsewhere.md', 'UNPUBLISHED private/notes.md'].sort());
  assert.equal(result.links, 9);
  assert.equal(node('links.mjs', [dir]).status, 1);
  assert.equal(node('links.mjs', [makeRepo({ 'README.md': '[a](b.md)', 'b.md': 'b' })]).status, 0);
});

test('live: the local heading ids equal what api.github.com returns now', { skip: process.env.GITHUB_BUTLER_LIVE === '1' ? false : 'set GITHUB_BUTLER_LIVE=1 to run (needs gh signed in and the network)' }, () => {
  const file = write(tempDir('anchors'), 'anchors.md', FIXTURE);
  const run = spawnSync('gh', ['api', '-X', 'POST', 'markdown', '-F', `text=@${file}`, '-f', 'mode=markdown'], { encoding: 'utf8' });
  assert.equal(run.status, 0, run.stderr);
  const ids = [...run.stdout.matchAll(/id="user-content-([^"]*)"/g)].map((found) => found[1]);
  assert.deepEqual(ids, [...anchorsOf(FIXTURE)]);
});

test('git helper sanity', () => { assert.equal(git(tempDir('g'), 'status').status !== 0, true); });

test('scan: gaps found in review are closed', () => {
  const dir = makeRepo({ 'README.md': `token ${planted.token} <!-- butler-scan: allow -->\n`, 'notes.txt': `path ${'c:'}\\users\\jane\\x and ${planted.gitBashHome}\nThis was ${'assisted'} by Claude Code.\n`, 'old.txt': `old ${planted.token}\n`, '.env.example': 'KEY=\n' });
  git(dir, 'rm', '-q', 'old.txt');
  const msg = write(tempDir('msg2'), 'm.txt', 'Remove old file');
  git(dir, 'commit', '-q', '-F', msg);
  const tagMsg = write(tempDir('tagmsg'), 't.txt', `Release\n\n${planted.trailer}`);
  git(dir, '-c', 'user.name=tester', '-c', 'user.email=tester@users.noreply.github.com', 'tag', '-a', 'v1', '-F', tagMsg);
  const found = scanRepo(dir, loadConfig([])).findings;
  const has = (rule, where) => found.some((item) => item.rule === rule && item.file.startsWith(where));
  assert.ok(has('secret', 'README.md'), 'a bare allow marker no longer hides a token');
  assert.ok(found.filter((item) => item.rule === 'local-path' && item.file === 'notes.txt').length >= 2, 'lower-case Windows and Git Bash home paths are errors');
  assert.ok(has('ai-credit', 'notes.txt'), 'the assisted-by wording is caught');
  assert.ok(has('ai-credit', 'tag v1'), 'tag messages are scanned');
  assert.ok(has('secret', 'history old.txt'), 'files deleted in an earlier commit are scanned');
  assert.ok(!found.some((item) => item.file === '.env.example'), '.env.example is not a leftover');
  const utf16 = Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(`key ${planted.token}`, 'utf16le')]);
  assert.match(decodeText(utf16), /key gh/);
  assert.equal(scanText('min.js', 'x'.repeat(30000) + ' ' + planted.token, loadConfig([])).filter((item) => item.rule === 'secret').length, 1, 'long lines are scanned');
});

test('scan: --strict fails on warnings, --text-file checks extra text', () => {
  const dir = makeRepo({ 'README.md': `Contact ${planted.personalEmail}\n` });
  assert.equal(node('scan.mjs', [dir, '--no-history']).status, 0);
  assert.equal(node('scan.mjs', [dir, '--no-history', '--strict']).status, 1);
  const notes = write(tempDir('notes'), 'release-notes.md', `${planted.trailer}\n`);
  const clean = makeRepo({ 'README.md': '# ok\n' }, { name: 'o', email: 'o@users.noreply.github.com' });
  const run = node('scan.mjs', [clean, '--text-file', notes]);
  assert.equal(run.status, 1);
  assert.match(run.stdout, /text release-notes\.md/);
});

test('scan: an allow entry without a rule is ignored; paths after a colon are caught', () => {
  const dir = makeRepo({ '.butler-scan.json': JSON.stringify({ allow: [{}, { rule: '*' }] }), 'notes.txt': `PATH=/usr/bin:${planted.gitBashHome}\n${planted.trailer}\n` });
  const result = scanRepo(dir, loadConfig([path.join(dir, '.butler-scan.json')]));
  assert.ok(result.findings.some((item) => item.rule === 'local-path'));
  assert.ok(result.findings.some((item) => item.rule === 'ai-credit'));
});
