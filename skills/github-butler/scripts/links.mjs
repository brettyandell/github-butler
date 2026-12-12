#!/usr/bin/env node
// github-butler links: checks every relative link and anchor in a repository's Markdown files the way
// GitHub resolves them, before the first push.
//
//   node links.mjs <repo folder> [--json]
//
// Checks: the target exists; the path has the same upper and lower case as on disk (GitHub is case
// sensitive, Windows and macOS usually are not); the target would be published (not ignored by
// .gitignore); the link stays inside the repository; and "#anchor" matches a heading id GitHub
// generates, or an id/name attribute, in the target Markdown file. Web links (https:, mailto: ...) are
// not fetched. Nothing is sent anywhere.
//
// Exit code: 1 when a link is broken, 0 otherwise, 2 for bad usage.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const MARKDOWN = /\.(md|markdown|mdown|mkdn)$/i;

// The text GitHub slugs for a heading: Markdown and HTML removed, the way it shows on the page.
export function headingText(raw) {
  let text = raw.trim().replace(/\s+#+\s*$/, '').trim();
  text = text.replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1');
  text = text.replace(/\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/\[([^\]]*)\]\[[^\]]*\]/g, '$1');
  text = text.replace(/<[^>]+>/g, '');
  text = text.replace(/`+([^`]*?)`+/g, '$1');
  text = text.replace(/(\*\*|~~|\*)(?=\S)([\s\S]*?\S)\1/g, '$2');
  text = text.replace(/(^|[^\w])__?(?=\S)([^_]*?\S)__?(?=[^\w]|$)/g, '$1$2');
  return text.replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'");
}
// GitHub's rule (the github-slugger algorithm), checked against the ids api.github.com returned for a
// fixture of awkward headings on 2026-12-12: lower case, drop everything that is not a letter, mark,
// number, underscore, hyphen or space, then spaces become hyphens. Repeats get -1, -2 ...
export function slug(text) {
  return text.toLowerCase().replace(/[^\p{L}\p{M}\p{N}\p{Pc} -]/gu, '').replace(/ /g, '-');
}

// Splits Markdown into lines outside fenced code, with inline code blanked out.
export function proseLines(text, keepCode = false) {
  const out = [];
  let fence = '';
  for (const line of text.split(/\r?\n/)) {
    const open = /^\s{0,3}(`{3,}|~{3,})/.exec(line);
    if (fence) { if (open && open[1][0] === fence[0] && open[1].length >= fence.length && !line.trim().slice(open[1].length).trim()) fence = ''; out.push(''); continue; }
    if (open) { fence = open[1]; out.push(''); continue; }
    out.push(keepCode ? line : line.replace(/(`+)[^`]*?\1/g, (code) => ' '.repeat(code.length)));
  }
  return out;
}

export function anchorsOf(text) {
  const anchors = new Set();
  const seen = new Map();
  const add = (base) => {
    let id = base;
    for (let count = seen.get(base) || 0; ; count++) { id = count ? `${base}-${count}` : base; if (!anchors.has(id)) { seen.set(base, count + 1); break; } }
    anchors.add(id);
  };
  const lines = proseLines(text, true);
  for (let index = 0; index < lines.length; index++) {
    const line = lines[index];
    const atx = /^\s{0,3}#{1,6}\s+(.*)$/.exec(line);
    if (atx) { add(slug(headingText(atx[1]))); continue; }
    const next = lines[index + 1];
    if (line.trim() && next !== undefined && /^\s{0,3}(=+|-+)\s*$/.test(next) && !/^\s{0,3}([-*_]\s*){3,}$/.test(line) && !/^\s*([-*+]|\d+\.)\s/.test(line)) { add(slug(headingText(line))); index++; continue; }
    for (const found of line.matchAll(/\b(?:id|name)\s*=\s*["']([^"']+)["']/g)) anchors.add(found[1]);
  }
  return anchors;
}

export function linksOf(text) {
  const links = [];
  proseLines(text).forEach((line, index) => {
    const push = (url) => links.push({ url, line: index + 1 });
    for (const found of line.matchAll(/\]\(\s*<([^>]+)>/g)) push(found[1]);
    for (const found of line.matchAll(/\]\(\s*([^)\s<][^)\s]*)/g)) push(found[1]);
    const ref = /^\s{0,3}\[[^\]]+\]:\s*<?([^\s>]+)>?/.exec(line);
    if (ref) push(ref[1]);
    for (const found of line.matchAll(/\b(?:src|href|srcset)\s*=\s*["']([^"']+)["']/gi)) push(found[1].split(/\s+/)[0]);
  });
  return links;
}

// The path with each part matched to the file system regardless of case, or '' when there is none.
function caseInsensitive(root, rel) {
  let dir = root;
  const parts = [];
  for (const part of rel.split('/').filter((item) => item && item !== '.')) {
    let names;
    try { names = fs.readdirSync(dir); } catch { return ''; }
    const hit = names.find((name) => name === part) || names.find((name) => name.toLowerCase() === part.toLowerCase());
    if (!hit) return '';
    parts.push(hit);
    dir = path.join(dir, hit);
  }
  return parts.join('/');
}

// True when every part of rel exists with exactly this case.
function exactCase(root, rel) {
  let dir = root;
  for (const part of rel.split('/').filter(Boolean)) {
    if (part === '.') continue;
    if (part === '..') { dir = path.dirname(dir); continue; }
    let names;
    try { names = fs.readdirSync(dir); } catch { return false; }
    if (!names.includes(part)) return false;
    dir = path.join(dir, part);
  }
  return true;
}

export function checkRepo(root) {
  const run = spawnSync('git', ['-c', 'safe.directory=*', '-C', root, 'ls-files', '-z', '--cached', '--others', '--exclude-standard'], { encoding: 'utf8', maxBuffer: 1 << 28 });
  let published = null;
  let files;
  if (run.status === 0) {
    files = run.stdout.split('\0').filter(Boolean).filter((name) => fs.existsSync(path.join(root, name)));
    published = new Set(files);
  } else {
    files = [];
    const walk = (dir) => { for (const entry of fs.readdirSync(path.join(root, dir), { withFileTypes: true })) { if (['.git', 'node_modules'].includes(entry.name)) continue; const rel = dir ? `${dir}/${entry.name}` : entry.name; if (entry.isDirectory()) walk(rel); else files.push(rel); } };
    walk('');
  }
  const publishedDir = (rel) => !published || published.has(rel) || [...published].some((name) => name.startsWith(rel.replace(/\/$/, '') + '/'));
  const cache = new Map();
  const anchorsFor = (rel) => { if (!cache.has(rel)) cache.set(rel, anchorsOf(fs.readFileSync(path.join(root, rel), 'utf8'))); return cache.get(rel); };
  const problems = [];
  let count = 0;
  for (const file of files.filter((name) => MARKDOWN.test(name))) {
    const text = fs.readFileSync(path.join(root, file), 'utf8');
    for (const { url, line } of linksOf(text)) {
      if (/^[a-z][a-z0-9+.-]*:/i.test(url) || url.startsWith('//')) continue;
      count++;
      const hash = url.indexOf('#');
      let target = hash >= 0 ? url.slice(0, hash) : url;
      const anchor = hash >= 0 ? url.slice(hash + 1) : '';
      target = target.split('?')[0];
      let decoded = target;
      try { decoded = decodeURIComponent(target); } catch { /* keep it as written */ }
      // GitHub resolves a leading slash from the repository root.
      const rel = decoded ? path.posix.normalize(decoded.startsWith('/') ? decoded.slice(1) : path.posix.join(path.posix.dirname(file), decoded)) : file;
      const report = (kind, detail) => problems.push({ kind, file, line, url, detail });
      if (rel.startsWith('..')) { report('OUTSIDE', 'points outside the repository'); continue; }
      const clean = rel.replace(/\/$/, '') || '.';
      const full = path.join(root, clean);
      // On a case-sensitive file system a wrong-case path does not exist at all; say what it should be.
      if (!fs.existsSync(full)) { const other = clean.includes('..') ? '' : caseInsensitive(root, clean); report(other ? 'CASE' : 'MISSING', other ? `the file is ${other}; GitHub matches letter case exactly` : 'no such file or folder'); continue; }
      if (clean !== '.' && !exactCase(root, clean)) { report('CASE', 'the letter case differs from the file on disk; GitHub would not find it'); continue; }
      if (clean !== '.' && !publishedDir(clean)) { report('UNPUBLISHED', 'the target is ignored by .gitignore or not added, so it will not be on GitHub'); continue; }
      if (anchor && MARKDOWN.test(clean) && fs.statSync(full).isFile()) {
        let wanted = anchor;
        try { wanted = decodeURIComponent(anchor); } catch { /* as written */ }
        wanted = wanted.replace(/^user-content-/, '');
        const found = anchorsFor(clean);
        if (!found.has(wanted) && !found.has(wanted.toLowerCase())) report('ANCHOR', `no heading or id "${wanted}" in ${clean}`);
      }
    }
  }
  return { files: files.filter((name) => MARKDOWN.test(name)).length, links: count, problems };
}

export function main(argv = process.argv.slice(2)) {
  if (argv.includes('--help') || argv.includes('-h')) {
    console.log(fs.readFileSync(new URL(import.meta.url), 'utf8').split('\n').slice(1).join('\n').split(/\n(?!\/\/)/)[0].split('\n').map((line) => line.replace(/^\/\/ ?/, '')).join('\n'));
    return 0;
  }
  const json = argv.includes('--json');
  const rest = argv.filter((arg) => arg !== '--json');
  if (rest.length !== 1 || rest[0].startsWith('--')) { console.error('Usage: node links.mjs <repo folder> [--json]'); return 2; }
  const root = path.resolve(rest[0]);
  if (!fs.existsSync(root)) { console.error(`${root} was not found.`); return 2; }
  const result = checkRepo(root);
  if (json) console.log(JSON.stringify({ ok: !result.problems.length, ...result }));
  else {
    for (const item of result.problems) console.log(`${item.kind.padEnd(11)} ${item.file}:${item.line}  ${item.url}  (${item.detail})`);
    console.log(`${result.files} Markdown file${result.files === 1 ? '' : 's'}, ${result.links} relative link${result.links === 1 ? '' : 's'}, ${result.problems.length} broken.`);
  }
  return result.problems.length ? 1 : 0;
}

const direct = process.argv[1] && (() => { try { return pathToFileURL(fs.realpathSync(process.argv[1])).href.toLowerCase() === import.meta.url.toLowerCase(); } catch { return false; } })();
if (direct) process.exit(main());
