#!/usr/bin/env node
// github-butler preview: shows how a repository will look on GitHub before it is pushed.
//
//   node preview.mjs <repo folder> [file.md ...] [options]
//
// Each Markdown file is rendered by GitHub's own Markdown renderer (the REST endpoint, through the gh
// CLI), styled with the github-markdown-css copy of GitHub's Markdown styles, placed in a stand-in of
// the page GitHub draws around it, and captured with headless Chrome, Chromium or Edge at a desktop
// width and a phone width. It writes PNG files and an index.html gallery of them.
// No dependencies beyond Node.js 18+, the gh CLI (signed in) and one of those browsers.
//
// Options
//   --slug owner/name     the repository on GitHub (default: from the origin remote, else owner/<folder>)
//   --out <folder>        where the images go (default: a new folder in the system temp folder)
//   --theme dark|light|both          default dark
//   --widths desktop,phone           default both
//   --page auto|file|repo  repo draws the repository home page around the README; file draws the file
//                          view. auto (default): repo for the README GitHub would show, file otherwise
//   --about "text"        the About text for the repo page
//   --website <url>       the website shown under the About text
//   --topics a,b,c        the topics for the repo page
//   --ci-standin          draw workflow status badges as "passing" (they cannot exist before the first run)
//   --crop <px>           capture only the top <px> CSS pixels of each page (for README pictures)
//   --hidpi               capture the desktop width at 2x instead of 1x (the phone width is always 2x)
//   --max-pixels <n>      tallest image in real pixels before a long page is split (default 8000: chat apps
//                         shrink taller images, and browsers cannot capture much over 16,000)
//   --keep-html           keep each generated page beside its image
//   --no-gallery          do not write index.html
//   --json                print the result as JSON on the last line
//
// What is sent where: the text of each Markdown file goes to api.github.com to be rendered (under the
// gh login). The browser also fetches the Markdown stylesheet from cdnjs.cloudflare.com and whatever
// remote images and badges the Markdown itself links to. Nothing else leaves the computer.
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

export const VERSION = '1.1.0';
export const MEASURED = '2026-12-12';
export const CSS_VERSION = '5.8.1';
export const VIEWS = {
  desktop: { width: 1280, height: 900, scale: 1, mobile: false },
  phone: { width: 390, height: 844, scale: 2, mobile: true },
};
export const FIDELITY = {
  github: "GitHub's own output: the Markdown HTML (api.github.com /markdown, mode=markdown, with alerts and task boxes added as github.com draws them for files).",
  styles: `Styles: github-markdown-css ${CSS_VERSION} (an open-source copy of GitHub's Markdown stylesheet, loaded from cdnjs).`,
  standin: `Stand-in: everything around the Markdown is drawn by this tool from the local repository, not GitHub's code. The repository page (header, file list, About box, tabs, counts) follows measurements of a signed-out github.com repository page taken on ${MEASURED}; the file view's frame is a simplified, unmeasured sketch.`,
  license: 'The license label is a guess from the LICENSE text; GitHub detects licenses by comparing the whole text and may show "View license".',
};

export class UsageError extends Error {}
export const USAGE = 'Usage: node preview.mjs <repo folder> [file.md ...] [--slug owner/name] [--out folder] [--theme dark|light|both] [--widths desktop,phone] [--page auto|file|repo] [--about text] [--website url] [--topics a,b] [--ci-standin] [--crop px] [--hidpi] [--max-pixels n] [--keep-html] [--no-gallery] [--json]';

// ---------- arguments ----------
export function parseArgs(argv) {
  const args = [...argv];
  const flag = (name) => { const at = args.indexOf(name); if (at < 0) return false; args.splice(at, 1); return true; };
  const option = (name, fallback) => {
    const at = args.indexOf(name);
    if (at < 0) return fallback;
    const value = args[at + 1];
    if (value === undefined || value.startsWith('--')) throw new UsageError(`${name} needs a value.`);
    args.splice(at, 2);
    return value;
  };
  const o = {
    json: flag('--json'), keepHtml: flag('--keep-html'), ciStandin: flag('--ci-standin'), hidpi: flag('--hidpi'), gallery: !flag('--no-gallery'),
    theme: option('--theme', 'dark'), widths: option('--widths', 'desktop,phone'), page: option('--page', 'auto'),
    about: option('--about', ''), website: option('--website', ''), topics: option('--topics', ''),
    slug: option('--slug', ''), out: option('--out', ''), crop: Number(option('--crop', '0')), maxPixels: Number(option('--max-pixels', '8000')),
  };
  const unknown = args.find((arg) => arg.startsWith('--'));
  if (unknown) throw new UsageError(`Unknown option ${unknown}.`);
  if (!args.length) throw new UsageError('Give the repository folder first.');
  o.root = path.resolve(args[0]);
  o.files = args.slice(1);
  o.themes = o.theme === 'both' ? ['dark', 'light'] : [o.theme];
  if (o.themes.some((theme) => theme !== 'dark' && theme !== 'light')) throw new UsageError('--theme is dark, light or both.');
  o.views = o.widths.split(',').map((name) => name.trim()).filter(Boolean);
  if (!o.views.length || o.views.some((name) => !VIEWS[name])) throw new UsageError('--widths takes desktop, phone or both, separated by a comma.');
  if (!['auto', 'file', 'repo'].includes(o.page)) throw new UsageError('--page is auto, file or repo.');
  if (!Number.isFinite(o.crop) || o.crop < 0) throw new UsageError('--crop is a number of CSS pixels.');
  if (!Number.isFinite(o.maxPixels)) throw new UsageError('--max-pixels is a number.');
  o.maxPixels = Math.max(2000, Math.min(16000, o.maxPixels));
  if (o.slug && !/^[\w.-]+\/[\w.-]+$/.test(o.slug)) throw new UsageError('--slug must look like owner/name.');
  o.topicList = o.topics.split(',').map((topic) => topic.trim()).filter(Boolean);
  return o;
}

export function slugFromRemote(url) {
  const found = /github\.com[:/]([^/\s]+)\/([^/\s]+?)(?:\.git)?\/?$/.exec(String(url || '').trim());
  return found ? `${found[1]}/${found[2]}` : '';
}

// GitHub shows the first README it finds in .github/, then the top folder, then docs/ (GitHub Docs, "About READMEs").
export function findReadme(root) {
  for (const folder of ['.github', '', 'docs']) {
    const dir = path.join(root, folder);
    if (!fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) continue;
    const hit = fs.readdirSync(dir).find((name) => /^readme(\.(md|markdown|mdown|mkdn))?$/i.test(name) && fs.statSync(path.join(dir, name)).isFile());
    if (hit) return folder ? `${folder}/${hit}` : hit;
  }
  return '';
}

// ---------- GitHub's renderer ----------
// The endpoint has no leading slash on purpose: Git Bash on Windows rewrites "/markdown" into a file path.
export function renderWithGh(text, mode, slug) {
  const temp = path.join(os.tmpdir(), `github-butler-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2)}.md`);
  fs.writeFileSync(temp, text);
  try {
    const args = ['api', '-X', 'POST', 'markdown', '-F', `text=@${temp}`, '-f', `mode=${mode}`];
    if (slug) args.push('-f', `context=${slug}`);
    const run = spawnSync('gh', args, { encoding: 'utf8', maxBuffer: 1 << 27 });
    if (run.error) throw new Error('The gh CLI was not found. Install it from https://cli.github.com and sign in with "gh auth login".');
    if (run.status !== 0) throw new Error(`GitHub did not render the Markdown: ${(run.stderr || run.stdout).trim()}`);
    return run.stdout;
  } finally { fs.rmSync(temp, { force: true }); }
}

// GitHub renders a file in "markdown" mode: single line breaks stay inside the paragraph and headings get
// anchors. The API's "markdown" mode leaves out two things a file on github.com does get: alerts
// ("> [!NOTE]") and task-list boxes. Both are added here; the alert titles and icons come from GitHub's
// own "gfm" output (see alertTitles) so they match what the site draws.
export const ALERT_TYPES = ['NOTE', 'TIP', 'IMPORTANT', 'WARNING', 'CAUTION'];
export function alertTitlesFrom(gfmHtml) {
  const titles = {};
  for (const found of gfmHtml.matchAll(/<div class="markdown-alert markdown-alert-(\w+)"[^>]*><p class="markdown-alert-title"[^>]*>([\s\S]*?)<\/p>/g)) titles[found[1]] = found[2];
  return titles;
}
export function addAlerts(html, titles = {}) {
  const opener = /<blockquote>\s*<p>\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\]([ \t]*<br\s*\/?>)?[ \t]*\n?/i;
  for (let guard = 0; guard < 500; guard++) {
    const found = opener.exec(html);
    if (!found) break;
    const type = found[1].toLowerCase();
    let depth = 1;
    const at = found.index + found[0].length;
    const tag = /<(\/?)blockquote\b[^>]*>/g;
    tag.lastIndex = at;
    let close = -1;
    for (let next = tag.exec(html); next; next = tag.exec(html)) { depth += next[1] ? -1 : 1; if (!depth) { close = next.index; break; } }
    if (close < 0) break;
    let body = html.slice(at, close);
    body = body.startsWith('</p>') ? body.slice(4) : '<p>' + body;
    const title = titles[type] || type[0].toUpperCase() + type.slice(1);
    html = html.slice(0, found.index) + `<div class="markdown-alert markdown-alert-${type}"><p class="markdown-alert-title">${title}</p>${body}</div>` + html.slice(close + '</blockquote>'.length);
  }
  return html;
}
export function addTaskBoxes(html) {
  return html.replace(/<li>(\s*<p>)?\[([ xX])\] /g, (all, para, mark) => `<li class="task-list-item">${para || ''}<input type="checkbox" class="task-list-item-checkbox" disabled${mark === ' ' ? '' : ' checked'}> `);
}

// What GitHub draws that the API returns as plain code or text.
// GitHub shows YAML front matter at the top of a Markdown file as a table (keys across, values below),
// but the Markdown API turns it into a rule and a heading. Split it off and draw the table here.
export function frontMatter(text) {
  const found = /^---\r?\n([\s\S]*?)\r?\n---[ \t]*(\r?\n|$)/.exec(text);
  if (!found) return { body: text, table: '' };
  const esc = (value) => String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const unquote = (value) => value.trim().replace(/^(["'])([\s\S]*)\1$/, '$2');
  const top = [];
  for (const line of found[1].split(/\r?\n/)) {
    const key = /^([A-Za-z0-9_-]+):\s*(.*)$/.exec(line);
    const sub = /^\s+([A-Za-z0-9_-]+):\s*(.*)$/.exec(line);
    if (key) top.push({ key: key[1], value: unquote(key[2]), children: [] });
    else if (sub && top.length) top[top.length - 1].children.push({ key: sub[1], value: unquote(sub[2]) });
    else if (line.trim() && top.length) top[top.length - 1].value += (top[top.length - 1].value ? ' ' : '') + line.trim();
  }
  const cell = (item) => (item.children.length ? `<table><thead><tr>${item.children.map((child) => `<th>${esc(child.key)}</th>`).join('')}</tr></thead><tbody><tr>${item.children.map((child) => `<td><div>${esc(child.value)}</div></td>`).join('')}</tr></tbody></table>` : `<div>${esc(item.value)}</div>`);
  const table = `<table><thead><tr>${top.map((item) => `<th>${esc(item.key)}</th>`).join('')}</tr></thead><tbody><tr>${top.map((item) => `<td>${cell(item)}</td>`).join('')}</tr></tbody></table>\n`;
  return { body: text.slice(found[0].length), table };
}

export function contentNotes(text) {
  const notes = [];
  const fences = [...text.matchAll(/^\s*(```+|~~~+)\s*([\w-]+)/gm)].map((found) => found[2].toLowerCase());
  if (fences.includes('mermaid')) notes.push('has a mermaid block: github.com draws the diagram, this preview shows the code');
  if (fences.some((lang) => ['geojson', 'topojson', 'stl'].includes(lang))) notes.push('has a map or 3D model block: github.com draws it, this preview shows the code');
  if (fences.includes('math') || /\$\$[\s\S]+?\$\$|\$`[^`]+`\$|(^|[^\\$\w])\$[^\s$][^$\n]*[^\s\\$]\$(?![\w$])/m.test(text)) notes.push('may contain math: github.com typesets it with MathJax, this preview shows the source');
  return notes;
}

const BADGE = /src="https:\/\/github\.com\/[^"/]+\/[^"/]+\/(?:actions\/)?workflows\/([^"/]+)\/badge\.svg[^"]*"/g;
export function ciBadges(html, root, standIn) {
  const found = [...html.matchAll(BADGE)].map((match) => match[1]);
  if (!found.length) return { html, note: '' };
  // Without the stand-in the real badge URL stays; whether it loads is checked after the page is drawn.
  if (!standIn) return { html, note: '' };
  const out = html.replace(BADGE, (all, workflow) => {
    let label = workflow.replace(/\.ya?ml$/, '');
    try { const named = /^name:\s*(.+)$/m.exec(fs.readFileSync(path.join(root, '.github', 'workflows', workflow), 'utf8')); if (named) label = named[1].trim().replace(/^["']|["']$/g, ''); } catch { /* keep the file name */ }
    return `src="https://img.shields.io/badge/${encodeURIComponent(label.replace(/-/g, '--'))}-passing-2ea043?logo=github&labelColor=555"`;
  });
  return { html: out, note: 'the workflow badge is a stand-in reading "passing" (the one simulated element in the Markdown); the real badge appears after the first workflow run' };
}

// ---------- fonts ----------
// GitHub's font stack starts with "Mona Sans VF", but on 2026-12-12 a repository page loaded no web font
// for it, so visitors see their system font: Segoe UI on Windows, San Francisco on macOS, Noto Sans or
// another fallback on Linux. Headless Chrome on Windows picked a wrong, very heavy face for bold
// "Segoe UI", so on Windows the font files are served by name and mapped with @font-face.
export const WINDOWS_FONTS = { 'segoeui.ttf': '400', 'segoeuii.ttf': '400i', 'seguisb.ttf': '600', 'segoeuib.ttf': '700' };
export function fontSetup(platform = process.platform, env = process.env, exists = fs.existsSync) {
  const dir = path.join(env.WINDIR || env.windir || 'C:\\Windows', 'Fonts');
  const windows = platform === 'win32' && Object.keys(WINDOWS_FONTS).every((name) => exists(path.join(dir, name)));
  const stack = `${windows ? 'GHSegoe,' : ''}-apple-system,BlinkMacSystemFont,"Segoe UI","Noto Sans",Helvetica,Arial,sans-serif,"Apple Color Emoji","Segoe UI Emoji"`;
  const css = windows ? ['@font-face{font-family:GHSegoe;src:url(/__preview/font/segoeui.ttf);font-weight:400}',
    '@font-face{font-family:GHSegoe;src:url(/__preview/font/segoeuii.ttf);font-weight:400;font-style:italic}',
    '@font-face{font-family:GHSegoe;src:url(/__preview/font/seguisb.ttf);font-weight:500 600}',
    '@font-face{font-family:GHSegoe;src:url(/__preview/font/segoeuib.ttf);font-weight:700}'].join('\n') : '';
  const note = windows ? 'fonts: Segoe UI from the Windows font folder, as Windows visitors see it'
    : platform === 'darwin' ? 'fonts: the macOS system font, as Mac visitors see it; Windows visitors see Segoe UI, so line breaks can differ'
      : platform === 'win32' ? 'fonts: Segoe UI files were not found in the Windows font folder; the browser picked its own face, so bold text may look too heavy'
        : 'fonts: Linux has neither Segoe UI nor San Francisco, so the browser uses Noto Sans or another fallback; most visitors see a different face and line breaks can differ';
  return { dir, windows, stack, css, note };
}

// ---------- the browser ----------
export function browserCandidates(platform = process.platform, env = process.env) {
  const list = [env.BROWSER_PATH, env.CHROME_PATH];
  if (platform === 'win32') {
    const roots = [env.PROGRAMFILES || 'C:\\Program Files', env['PROGRAMFILES(X86)'] || env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)', env.LOCALAPPDATA].filter(Boolean);
    for (const root of roots) list.push(path.win32.join(root, 'Google', 'Chrome', 'Application', 'chrome.exe'), path.win32.join(root, 'Chromium', 'Application', 'chrome.exe'));
    for (const root of roots) list.push(path.win32.join(root, 'Microsoft', 'Edge', 'Application', 'msedge.exe'));
  } else if (platform === 'darwin') {
    for (const app of ['Google Chrome', 'Chromium', 'Microsoft Edge', 'Google Chrome Canary']) {
      const exe = app === 'Google Chrome Canary' ? 'Google Chrome Canary' : app;
      list.push(`/Applications/${app}.app/Contents/MacOS/${exe}`);
      if (env.HOME) list.push(`${env.HOME}/Applications/${app}.app/Contents/MacOS/${exe}`);
    }
  } else {
    const names = ['google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser', 'microsoft-edge', 'microsoft-edge-stable'];
    for (const dir of String(env.PATH || '').split(':').filter(Boolean)) for (const name of names) list.push(path.posix.join(dir, name));
    list.push('/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser', '/snap/bin/chromium', '/usr/bin/microsoft-edge', '/opt/google/chrome/chrome');
  }
  return [...new Set(list.filter(Boolean))];
}
export function findBrowser(platform = process.platform, env = process.env) {
  return browserCandidates(platform, env).find((candidate) => { try { return fs.statSync(candidate).isFile(); } catch { return false; } }) || '';
}
// Chrome refuses to start as root without --no-sandbox (containers, some CI images). Elsewhere the sandbox stays on.
export function browserArgs(profile, platform = process.platform, env = process.env) {
  const args = ['--headless=new', '--disable-gpu', '--hide-scrollbars', '--no-first-run', '--no-default-browser-check', '--force-color-profile=srgb', '--remote-debugging-pipe', `--user-data-dir=${profile}`];
  const root = typeof process.getuid === 'function' && process.getuid() === 0;
  if (platform === 'linux' && (root || env.GITHUB_BUTLER_NO_SANDBOX === '1')) args.push('--no-sandbox');
  args.push('about:blank');
  return args;
}
export function launch(browser, profile) {
  const child = spawn(browser, browserArgs(profile), { stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'] });
  const [, , , toBrowser, fromBrowser] = child.stdio;
  const pending = new Map();
  let last = 0;
  let text = '';
  const drop = (error) => { for (const call of pending.values()) { clearTimeout(call.timer); call.reject(error); } pending.clear(); };
  fromBrowser.setEncoding('utf8');
  fromBrowser.on('data', (chunk) => {
    text += chunk;
    for (let end = text.indexOf('\0'); end >= 0; end = text.indexOf('\0')) {
      let message = {};
      try { message = JSON.parse(text.slice(0, end)); } catch { /* not a message */ }
      text = text.slice(end + 1);
      const call = message.id && pending.get(message.id);
      if (!call) continue;
      pending.delete(message.id);
      clearTimeout(call.timer);
      if (message.error) call.reject(new Error(`${call.method}: ${message.error.message}`)); else call.resolve(message.result);
    }
  });
  toBrowser.on('error', () => {});
  fromBrowser.on('error', () => {});
  child.on('error', (error) => drop(new Error(`the browser did not start: ${error.message}`)));
  child.on('exit', () => drop(new Error('the browser closed before it answered')));
  const send = (method, params = {}, sessionId) => new Promise((resolve, reject) => {
    if (child.exitCode !== null || child.signalCode !== null) { reject(new Error('the browser is not running')); return; }
    const id = ++last;
    const timer = setTimeout(() => { pending.delete(id); reject(new Error(`${method} got no answer in 60 s`)); }, 60000);
    pending.set(id, { resolve, reject, timer, method });
    toBrowser.write(JSON.stringify({ id, method, params, sessionId }) + '\0');
  });
  return { child, send };
}

// ---------- facts about the local repository ----------
const LANGUAGES = {
  '.js': ['JavaScript', '#f1e05a'], '.mjs': ['JavaScript', '#f1e05a'], '.cjs': ['JavaScript', '#f1e05a'], '.jsx': ['JavaScript', '#f1e05a'],
  '.ts': ['TypeScript', '#3178c6'], '.tsx': ['TypeScript', '#3178c6'], '.py': ['Python', '#3572A5'], '.sh': ['Shell', '#89e051'], '.bash': ['Shell', '#89e051'],
  '.ps1': ['PowerShell', '#012456'], '.psm1': ['PowerShell', '#012456'], '.html': ['HTML', '#e34c26'], '.css': ['CSS', '#663399'], '.scss': ['SCSS', '#c6538c'],
  '.go': ['Go', '#00ADD8'], '.rs': ['Rust', '#dea584'], '.java': ['Java', '#b07219'], '.kt': ['Kotlin', '#A97BFF'], '.cs': ['C#', '#178600'],
  '.cpp': ['C++', '#f34b7d'], '.cc': ['C++', '#f34b7d'], '.hpp': ['C++', '#f34b7d'], '.c': ['C', '#555555'], '.h': ['C', '#555555'], '.rb': ['Ruby', '#701516'],
  '.swift': ['Swift', '#F05138'], '.php': ['PHP', '#4F5D95'], '.lua': ['Lua', '#000080'], '.dart': ['Dart', '#00B4AB'], '.vue': ['Vue', '#41b883'], '.svelte': ['Svelte', '#ff3e00'],
};
// An approximation of GitHub Linguist: bytes per language by file extension, leaving out documentation,
// vendored and generated folders. Linguist itself also looks at content and .gitattributes overrides.
export function languageStats(root, names) {
  const bytes = new Map();
  for (const name of names) {
    if (/(^|\/)(docs?|documentation|vendor|node_modules|dist|build|third[-_]party)\//i.test(name) || /\.min\.(js|css)$/i.test(name)) continue;
    const lang = LANGUAGES[path.extname(name).toLowerCase()];
    if (!lang) continue;
    let size = 0;
    try { size = fs.statSync(path.join(root, name)).size; } catch { continue; }
    const entry = bytes.get(lang[0]) || { name: lang[0], color: lang[1], bytes: 0 };
    entry.bytes += size;
    bytes.set(lang[0], entry);
  }
  const total = [...bytes.values()].reduce((sum, entry) => sum + entry.bytes, 0);
  return [...bytes.values()].sort((a, b) => b.bytes - a.bytes).map((entry) => ({ ...entry, percent: total ? Math.round((entry.bytes / total) * 1000) / 10 : 0 }));
}

export function repoFacts(root, owner) {
  const git = (...args) => { const run = spawnSync('git', ['-c', 'safe.directory=*', '-C', root, ...args], { encoding: 'utf8' }); return run.status === 0 ? run.stdout.trim() : ''; };
  // Tracked files plus new files that .gitignore does not exclude: what "git add -A" would publish.
  // -z: without it git quotes names with non-ASCII letters, and they would drop out of the list.
  const run = spawnSync('git', ['-c', 'safe.directory=*', '-C', root, 'ls-files', '-z', '--cached', '--others', '--exclude-standard'], { encoding: 'utf8', maxBuffer: 1 << 28 });
  let names;
  if (run.status === 0) names = run.stdout.split('\0').filter(Boolean);
  else {
    // Not a git repository: every file under the folder except .git and node_modules.
    names = [];
    const walk = (dir) => { for (const entry of fs.readdirSync(path.join(root, dir), { withFileTypes: true })) { if (['.git', 'node_modules'].includes(entry.name)) continue; const rel = dir ? `${dir}/${entry.name}` : entry.name; if (entry.isDirectory()) walk(rel); else if (entry.isFile()) names.push(rel); } };
    walk('');
  }
  names = names.filter((name) => fs.existsSync(path.join(root, name)));
  const folders = new Set();
  const top = new Set();
  for (const name of names) { const cut = name.indexOf('/'); if (cut > 0) folders.add(name.slice(0, cut)); else top.add(name); }
  // GitHub lists folders first, then files, each in code-point order (dot files, then upper case, then lower case).
  const byName = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
  const tags = git('tag', '--sort=-creatordate').split('\n').filter(Boolean);
  const licenseFile = [...top].find((name) => /^(licen[cs]e|copying)(\.|$)/i.test(name));
  let license = '';
  if (licenseFile) {
    const head = fs.readFileSync(path.join(root, licenseFile), 'utf8').slice(0, 600);
    const full = fs.readFileSync(path.join(root, licenseFile), 'utf8');
    // GitHub (licensee) matches the whole text; a shortened MIT text is shown as "View license" there.
    license = /Permission is hereby granted, free of charge/i.test(full) && /THE SOFTWARE IS PROVIDED "AS IS"/i.test(full) ? 'MIT license' : /Apache License/i.test(head) ? 'Apache-2.0 license'
      : /GNU AFFERO/i.test(head) ? 'AGPL-3.0 license' : /GNU LESSER/i.test(head) ? 'LGPL license' : /GNU GENERAL PUBLIC/i.test(head) ? 'GPL-3.0 license'
        : /Mozilla Public License/i.test(head) ? 'MPL-2.0 license' : /BSD/i.test(head) ? 'BSD license' : /unlicense/i.test(head) ? 'Unlicense license' : 'View license';
  }
  const has = (pattern) => names.some((name) => pattern.test(name));
  return {
    names, folders: [...folders].sort(byName), files: [...top].sort(byName),
    message: git('log', '-1', '--format=%s') || 'Initial commit', count: Number(git('rev-list', '--count', 'HEAD')) || 1,
    author: owner, branch: git('branch', '--show-current') || 'main', tags, license, licenseFile,
    security: has(/^(\.github\/|docs\/)?SECURITY\.md$/i), contributing: has(/^(\.github\/|docs\/)?CONTRIBUTING\.md$/i), conduct: has(/^(\.github\/|docs\/)?CODE_OF_CONDUCT\.md$/i),
    languages: languageStats(root, names),
  };
}

// ---------- the pages ----------
const escapeHtml = (text) => String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const CSS_URL = (theme) => `https://cdnjs.cloudflare.com/ajax/libs/github-markdown-css/${CSS_VERSION}/github-markdown-${theme}.min.css`;
// Colours read from github.com (dark, 2026-12-12) and GitHub's Primer light theme.
const COLORS = {
  dark: { canvas: '#0d1117', inset: '#010409', mktg: '#000000', subtle: '#151b23', border: '#3d444d', muted: '#9198a1', fg: '#f0f6fc', link: '#4493f8', btn: '#212830', topic: 'rgba(56,139,253,0.1)', green: '#3fb950', folder: '#9198a1', badge: 'rgba(101,108,118,0.2)' },
  light: { canvas: '#ffffff', inset: '#f6f8fa', mktg: '#ffffff', subtle: '#f6f8fa', border: '#d1d9e0', muted: '#59636e', fg: '#1f2328', link: '#0969da', btn: '#f6f8fa', topic: '#ddf4ff', green: '#1a7f37', folder: '#54aeff', badge: 'rgba(129,139,152,0.12)' },
};
const ICON = {
  book: 'M0 1.75A.75.75 0 0 1 .75 1h4.253c1.227 0 2.317.59 3 1.501A3.743 3.743 0 0 1 11.006 1h4.245a.75.75 0 0 1 .75.75v10.5a.75.75 0 0 1-.75.75h-4.507a2.25 2.25 0 0 0-1.591.659l-.622.621a.75.75 0 0 1-1.06 0l-.622-.621A2.25 2.25 0 0 0 5.258 13H.75a.75.75 0 0 1-.75-.75Zm7.251 10.324.004-5.073-.002-2.253A2.25 2.25 0 0 0 5.003 2.5H1.5v9h3.757a3.75 3.75 0 0 1 1.994.574ZM8.755 4.75l-.004 7.322a3.752 3.752 0 0 1 1.992-.572H14.5v-9h-3.495a2.25 2.25 0 0 0-2.25 2.25Z',
  repo: 'M2 2.5A2.5 2.5 0 0 1 4.5 0h8.75a.75.75 0 0 1 .75.75v12.5a.75.75 0 0 1-.75.75h-2.5a.75.75 0 0 1 0-1.5h1.75v-2h-8a1 1 0 0 0-.714 1.7.75.75 0 1 1-1.072 1.05A2.495 2.495 0 0 1 2 11.5Zm10.5-1h-8a1 1 0 0 0-1 1v6.708A2.486 2.486 0 0 1 4.5 9h8ZM5 12.25a.25.25 0 0 1 .25-.25h3.5a.25.25 0 0 1 .25.25v3.25a.25.25 0 0 1-.4.2l-1.45-1.087a.249.249 0 0 0-.3 0L5.4 15.7a.25.25 0 0 1-.4-.2Z',
  folder: 'M1.75 1A1.75 1.75 0 0 0 0 2.75v10.5C0 14.216.784 15 1.75 15h12.5A1.75 1.75 0 0 0 16 13.25v-8.5A1.75 1.75 0 0 0 14.25 3H7.5a.25.25 0 0 1-.2-.1l-.9-1.2C6.07 1.26 5.55 1 5 1H1.75Z',
  file: 'M2 1.75C2 .784 2.784 0 3.75 0h6.586c.464 0 .909.184 1.237.513l2.914 2.914c.329.328.513.773.513 1.237v9.586A1.75 1.75 0 0 1 13.25 16h-9.5A1.75 1.75 0 0 1 2 14.25Zm1.75-.25a.25.25 0 0 0-.25.25v12.5c0 .138.112.25.25.25h9.5a.25.25 0 0 0 .25-.25V6h-2.75A1.75 1.75 0 0 1 9 4.25V1.5Zm6.75.062V4.25c0 .138.112.25.25.25h2.688l-.011-.013-2.914-2.914-.013-.011Z',
  law: 'M8.75.75V2h.985c.304 0 .603.08.867.231l1.29.736c.038.022.08.033.124.033h2.234a.75.75 0 0 1 0 1.5h-.427l2.111 4.692a.75.75 0 0 1-.154.838l-.53-.53.529.531-.001.002-.002.002-.006.006-.006.005-.01.01-.045.04c-.21.176-.441.327-.686.45C14.556 10.78 13.88 11 13 11a4.498 4.498 0 0 1-2.023-.454 3.544 3.544 0 0 1-.686-.45l-.045-.04-.016-.015-.006-.006-.004-.004v-.001a.75.75 0 0 1-.154-.838L12.178 4.5h-.162c-.305 0-.604-.079-.868-.231l-1.29-.736a.245.245 0 0 0-.124-.033H8.75V13h2.5a.75.75 0 0 1 0 1.5h-6.5a.75.75 0 0 1 0-1.5h2.5V3.5h-.984a.245.245 0 0 0-.124.033l-1.289.737c-.265.15-.564.23-.869.23h-.162l2.112 4.692a.75.75 0 0 1-.154.838l-.53-.53.529.531-.001.002-.002.002-.006.006-.016.015-.045.04c-.21.176-.441.327-.686.45C4.556 10.78 3.88 11 3 11a4.498 4.498 0 0 1-2.023-.454 3.544 3.544 0 0 1-.686-.45l-.045-.04-.016-.015-.006-.006-.004-.004v-.001a.75.75 0 0 1-.154-.838L2.178 4.5H1.75a.75.75 0 0 1 0-1.5h2.234a.249.249 0 0 0 .125-.033l1.288-.737c.265-.15.564-.23.869-.23h.984V.75a.75.75 0 0 1 1.5 0Zm2.945 8.477c.285.135.718.273 1.305.273s1.02-.138 1.305-.273L13 6.327Zm-10 0c.285.135.718.273 1.305.273s1.02-.138 1.305-.273L3 6.327Z',
  star: 'M8 .25a.75.75 0 0 1 .673.418l1.882 3.815 4.21.612a.75.75 0 0 1 .416 1.279l-3.046 2.97.719 4.192a.751.751 0 0 1-1.088.791L8 12.347l-3.766 1.98a.75.75 0 0 1-1.088-.79l.72-4.194L.818 6.374a.75.75 0 0 1 .416-1.28l4.21-.611L7.327.668A.75.75 0 0 1 8 .25Zm0 2.445L6.615 5.5a.75.75 0 0 1-.564.41l-3.097.45 2.24 2.184a.75.75 0 0 1 .216.664l-.528 3.084 2.769-1.456a.75.75 0 0 1 .698 0l2.77 1.456-.53-3.084a.75.75 0 0 1 .216-.664l2.24-2.183-3.096-.45a.75.75 0 0 1-.564-.41L8 2.694Z',
  eye: 'M8 2c1.981 0 3.671.992 4.933 2.078 1.27 1.091 2.187 2.345 2.637 3.023a1.62 1.62 0 0 1 0 1.798c-.45.678-1.367 1.932-2.637 3.023C11.67 13.008 9.981 14 8 14c-1.981 0-3.671-.992-4.933-2.078C1.797 10.83.88 9.576.43 8.898a1.62 1.62 0 0 1 0-1.798c.45-.677 1.367-1.931 2.637-3.022C4.33 2.992 6.019 2 8 2ZM1.679 7.932a.12.12 0 0 0 0 .136c.411.622 1.241 1.75 2.366 2.717C5.176 11.758 6.527 12.5 8 12.5c1.473 0 2.825-.742 3.955-1.715 1.124-.967 1.954-2.096 2.366-2.717a.12.12 0 0 0 0-.136c-.412-.621-1.242-1.75-2.366-2.717C10.824 4.242 9.473 3.5 8 3.5c-1.473 0-2.825.742-3.955 1.715-1.124.967-1.954 2.096-2.366 2.717ZM8 10a2 2 0 1 1-.001-3.999A2 2 0 0 1 8 10Z',
  fork: 'M5 5.372v.878c0 .414.336.75.75.75h4.5a.75.75 0 0 0 .75-.75v-.878a2.25 2.25 0 1 1 1.5 0v.878a2.25 2.25 0 0 1-2.25 2.25h-1.5v2.128a2.251 2.251 0 1 1-1.5 0V8.5h-1.5A2.25 2.25 0 0 1 3.5 6.25v-.878a2.25 2.25 0 1 1 1.5 0ZM5 3.25a.75.75 0 1 0-1.5 0 .75.75 0 0 0 1.5 0Zm6.75.75a.75.75 0 1 0 0-1.5.75.75 0 0 0 0 1.5Zm-3 8.75a.75.75 0 1 0-1.5 0 .75.75 0 0 0 1.5 0Z',
  branch: 'M9.5 3.25a2.25 2.25 0 1 1 3 2.122V6A2.5 2.5 0 0 1 10 8.5H6a1 1 0 0 0-1 1v1.128a2.251 2.251 0 1 1-1.5 0V5.372a2.25 2.25 0 1 1 1.5 0v1.836A2.493 2.493 0 0 1 6 7h4a1 1 0 0 0 1-1v-.628A2.25 2.25 0 0 1 9.5 3.25Zm-6 0a.75.75 0 1 0 1.5 0 .75.75 0 0 0-1.5 0Zm8.25-.75a.75.75 0 1 0 0 1.5.75.75 0 0 0 0-1.5ZM4.25 12a.75.75 0 1 0 0 1.5.75.75 0 0 0 0-1.5Z',
  tag: 'M1 7.775V2.75C1 1.784 1.784 1 2.75 1h5.025c.464 0 .91.184 1.238.513l6.25 6.25a1.75 1.75 0 0 1 0 2.474l-5.026 5.026a1.75 1.75 0 0 1-2.474 0l-6.25-6.25A1.752 1.752 0 0 1 1 7.775Zm1.5 0c0 .066.026.13.073.177l6.25 6.25a.25.25 0 0 0 .354 0l5.025-5.025a.25.25 0 0 0 0-.354l-6.25-6.25a.25.25 0 0 0-.177-.073H2.75a.25.25 0 0 0-.25.25ZM6 5a1 1 0 1 1 0 2 1 1 0 0 1 0-2Z',
  pulse: 'M6 2c.306 0 .582.187.696.471L10 10.731l1.304-3.26A.751.751 0 0 1 12 7h3.25a.75.75 0 0 1 0 1.5h-2.742l-1.812 4.528a.751.751 0 0 1-1.392 0L6 4.77 4.696 8.03A.75.75 0 0 1 4 8.5H.75a.75.75 0 0 1 0-1.5h2.742l1.812-4.529A.751.751 0 0 1 6 2Z',
  bell: 'M8 16a2 2 0 0 0 1.985-1.75c.017-.137-.097-.25-.235-.25h-3.5c-.138 0-.252.113-.235.25A2 2 0 0 0 8 16ZM3 5a5 5 0 0 1 10 0v2.947c0 .05.015.098.042.139l1.703 2.555A1.519 1.519 0 0 1 13.482 13H2.518a1.516 1.516 0 0 1-1.263-2.36l1.703-2.554A.255.255 0 0 0 3 7.947Zm5-3.5A3.5 3.5 0 0 0 4.5 5v2.947c0 .346-.102.683-.294.97l-1.703 2.556a.017.017 0 0 0-.003.01l.001.006c0 .002.002.004.004.006l.006.004.007.001h10.964l.007-.001.006-.004.004-.006.001-.007a.017.017 0 0 0-.003-.01l-1.703-2.554a1.745 1.745 0 0 1-.294-.97V5A3.5 3.5 0 0 0 8 1.5Z',
  link: 'm7.775 3.275 1.25-1.25a3.5 3.5 0 1 1 4.95 4.95l-2.5 2.5a3.5 3.5 0 0 1-4.95 0 .751.751 0 0 1 .018-1.042.751.751 0 0 1 1.042-.018 1.998 1.998 0 0 0 2.83 0l2.5-2.5a2.002 2.002 0 0 0-2.83-2.83l-1.25 1.25a.751.751 0 0 1-1.042-.018.751.751 0 0 1-.018-1.042Zm-4.69 9.64a1.998 1.998 0 0 0 2.83 0l1.25-1.25a.751.751 0 0 1 1.042.018.751.751 0 0 1 .018 1.042l-1.25 1.25a3.5 3.5 0 1 1-4.95-4.95l2.5-2.5a3.5 3.5 0 0 1 4.95 0 .751.751 0 0 1-.018 1.042.751.751 0 0 1-1.042.018 1.998 1.998 0 0 0-2.83 0l-2.5 2.5a1.998 1.998 0 0 0 0 2.83Z',
  people: 'M2 5.5a3.5 3.5 0 1 1 5.898 2.549 5.508 5.508 0 0 1 3.034 4.084.75.75 0 1 1-1.482.235 4 4 0 0 0-7.9 0 .75.75 0 0 1-1.482-.236A5.507 5.507 0 0 1 3.102 8.05 3.493 3.493 0 0 1 2 5.5ZM11 4a3.001 3.001 0 0 1 2.22 5.018 5.01 5.01 0 0 1 2.56 3.012.749.749 0 0 1-.885.954.752.752 0 0 1-.549-.514 3.507 3.507 0 0 0-2.522-2.372.75.75 0 0 1-.574-.73v-.352a.75.75 0 0 1 .416-.672A1.5 1.5 0 0 0 11 5.5.75.75 0 0 1 11 4Zm-5.5-.5a2 2 0 1 0-.001 3.999A2 2 0 0 0 5.5 3.5Z',
  conduct: 'M8.048 2.241c.964-.709 2.079-1.238 3.325-1.241a4.616 4.616 0 0 1 3.282 1.355c.41.408.757.86.996 1.428.238.568.348 1.206.347 1.968 0 2.193-1.505 4.254-3.081 5.862-1.496 1.526-3.213 2.796-4.249 3.563l-.22.163a.749.749 0 0 1-.895 0l-.221-.163c-1.036-.767-2.753-2.037-4.249-3.563C1.51 10.008.007 7.952.002 5.762a4.614 4.614 0 0 1 1.353-3.407C3.123.585 6.223.537 8.048 2.24Zm-1.153.983c-1.25-1.033-3.321-.967-4.48.191a3.115 3.115 0 0 0-.913 2.335c0 1.556 1.109 3.24 2.652 4.813C5.463 11.898 6.96 13.032 8 13.805c.353-.262.758-.565 1.191-.905l-1.326-1.223a.75.75 0 0 1 1.018-1.102l1.48 1.366c.328-.281.659-.577.984-.887L9.99 9.802a.75.75 0 1 1 1.019-1.103l1.384 1.28c.295-.329.566-.661.81-.995L12.92 8.7l-1.167-1.168c-.674-.671-1.78-.664-2.474.03-.268.269-.538.537-.802.797-.893.882-2.319.843-3.185-.032-.346-.35-.693-.697-1.043-1.047a.75.75 0 0 1-.04-1.016c.162-.191.336-.401.52-.623.62-.748 1.356-1.637 2.166-2.417Zm7.112 4.442c.313-.65.491-1.293.491-1.916v-.001c0-.614-.088-1.045-.23-1.385-.143-.339-.357-.633-.673-.949a3.111 3.111 0 0 0-2.218-.915c-1.092.003-2.165.627-3.226 1.602-.823.755-1.554 1.637-2.228 2.45l-.127.154.562.566a.755.755 0 0 0 1.066.02l.794-.79c1.258-1.258 3.312-1.31 4.594-.032.396.394.792.791 1.173 1.173Z',
  shield: 'M7.467.133a1.748 1.748 0 0 1 1.066 0l5.25 1.68A1.75 1.75 0 0 1 15 3.48V7c0 1.566-.32 3.182-1.303 4.682-.983 1.498-2.585 2.813-5.032 3.855a1.697 1.697 0 0 1-1.33 0c-2.447-1.042-4.049-2.357-5.032-3.855C1.32 10.182 1 8.566 1 7V3.48a1.75 1.75 0 0 1 1.217-1.667Zm.61 1.429a.25.25 0 0 0-.153 0l-5.25 1.68a.25.25 0 0 0-.174.238V7c0 1.358.275 2.666 1.057 3.86.784 1.194 2.121 2.34 4.366 3.297a.196.196 0 0 0 .154 0c2.245-.956 3.582-2.104 4.366-3.298C13.225 9.666 13.5 8.36 13.5 7V3.48a.251.251 0 0 0-.174-.237l-5.25-1.68ZM8.75 4.75v3a.75.75 0 0 1-1.5 0v-3a.75.75 0 0 1 1.5 0ZM9 10.5a1 1 0 1 1-2 0 1 1 0 0 1 2 0Z',
  mark: 'M8 0c4.42 0 8 3.58 8 8a8.013 8.013 0 0 1-5.45 7.59c-.4.08-.55-.17-.55-.38 0-.27.01-1.13.01-2.2 0-.75-.25-1.23-.54-1.48 1.78-.2 3.65-.88 3.65-3.95 0-.88-.31-1.59-.82-2.15.08-.2.36-1.02-.08-2.12 0 0-.67-.22-2.2.82-.64-.18-1.32-.27-2-.27-.68 0-1.36.09-2 .27-1.53-1.03-2.2-.82-2.2-.82-.44 1.1-.16 1.92-.08 2.12-.51.56-.82 1.28-.82 2.15 0 3.06 1.86 3.75 3.64 3.95-.23.2-.44.55-.51 1.07-.46.21-1.61.55-2.33-.66-.15-.24-.6-.83-1.23-.82-.67.01-.27.38.01.53.34.19.73.9.82 1.13.16.45.68 1.31 2.69.94 0 .67.01 1.3.01 1.49 0 .21-.15.45-.55.38A7.995 7.995 0 0 1 0 8c0-4.42 3.58-8 8-8Z',
  code: 'm11.28 3.22 4.25 4.25a.75.75 0 0 1 0 1.06l-4.25 4.25a.749.749 0 0 1-1.275-.326.749.749 0 0 1 .215-.734L13.94 8l-3.72-3.72a.749.749 0 0 1 .326-1.275.749.749 0 0 1 .734.215Zm-6.56 0a.751.751 0 0 1 1.042.018.751.751 0 0 1 .018 1.042L2.06 8l3.72 3.72a.749.749 0 0 1-.326 1.275.749.749 0 0 1-.734-.215L.47 8.53a.75.75 0 0 1 0-1.06Z',
};
const icon = (name, size = 16) => `<svg viewBox="0 0 16 16" width="${size}" height="${size}" fill="currentColor" aria-hidden="true"><path d="${ICON[name]}"/></svg>`;

function shell(theme, fonts, baseHref, inner, extraCss = '') {
  const c = COLORS[theme];
  const other = theme === 'dark' ? 'light' : 'dark';
  return `<!doctype html><html lang="en" data-color-mode="${theme}" data-${theme}-theme="${theme}"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><base href="${baseHref}">
<link rel="stylesheet" href="${CSS_URL(theme)}">
<style>${fonts.css}
html,body{margin:0;background:${c.canvas};color:${c.fg};font-family:${fonts.stack};font-size:14px;line-height:1.5}
*{box-sizing:border-box}
.markdown-body{font-family:${fonts.stack}!important;background:transparent}
.markdown-body [src$="#gh-${other}-mode-only"],.markdown-body [href$="#gh-${other}-mode-only"]{display:none}
.markdown-body .task-list-item{list-style-type:none}
.markdown-body .task-list-item-checkbox{margin:0 .2em .25em -1.4em;vertical-align:middle}
.markdown-body .anchor{display:none}
.markdown-body .markdown-heading{position:relative}
a{color:${c.link};text-decoration:none}
.muted{color:${c.muted}}
svg{vertical-align:text-bottom}
.stand{font:12px/1.5 ${fonts.stack};padding:6px 16px;background:${c.subtle};color:${c.muted};border-bottom:1px solid ${c.border}}
${extraCss}</style></head><body>${inner}</body></html>`;
}

// The page GitHub draws for one Markdown file (the "Preview" tab of the file view).
export function filePage(theme, view, file, html, fonts, slug) {
  const c = COLORS[theme];
  const phone = view.mobile;
  const [owner, name] = slug.split('/');
  const posix = file.replace(/\\/g, '/');
  const dir = path.posix.dirname(posix);
  const crumbs = [name, ...posix.split('/')].map((part, index, all) => index === all.length - 1 ? `<b>${escapeHtml(part)}</b>` : `<a>${escapeHtml(part)}</a>`).join('<span class="sep">/</span>');
  const css = `.wrap{max-width:${phone ? 'none' : '1280px'};margin:0 auto;padding:${phone ? '16px 0 32px' : '24px 32px 40px'}}
.path{display:flex;gap:4px;align-items:center;flex-wrap:wrap;font-size:${phone ? '16px' : '14px'};padding:${phone ? '0 16px 12px' : '0 0 16px'}}.path a{font-weight:600}.path b{font-weight:600}.path .sep{color:${c.muted};padding:0 2px}
.box{border:1px solid ${c.border};border-radius:6px;${phone ? 'border-left:0;border-right:0;border-radius:0;' : ''}}
.bar{display:flex;align-items:center;gap:8px;padding:8px 16px;border-bottom:1px solid ${c.border};background:${c.subtle};border-radius:${phone ? '0' : '6px 6px 0 0'}}
.seg{display:inline-flex;border:1px solid ${c.border};border-radius:6px;overflow:hidden;font-size:12px;font-weight:600}.seg span{padding:3px 12px}.seg .on{background:${c.canvas};}.seg span+span{border-left:1px solid ${c.border};color:${c.muted}}
.markdown-body{padding:${phone ? '16px' : '32px'}}`;
  const inner = `<div class="stand">Preview by github-butler. The Markdown is GitHub's own rendering; the page around it is a stand-in.</div>
<div class="wrap"><div class="path">${crumbs}</div><div class="box"><div class="bar"><span class="seg"><span class="on">Preview</span><span>Code</span><span>Blame</span></span><span class="muted" style="font-size:12px">${escapeHtml(owner)}</span></div><article class="markdown-body">${html}</article></div></div>`;
  return shell(theme, fonts, '/' + (dir === '.' ? '' : dir + '/'), inner, css);
}

// The repository home page as a signed-out visitor sees it. Sizes follow github.com as measured on
// 2026-12-12 at 1280 and 390 CSS px. The README inside is GitHub's own output.
export function repoPage(theme, view, file, html, fonts, slug, facts, extra = {}) {
  const c = COLORS[theme];
  const phone = view.mobile;
  const [owner, repoName] = slug.split('/');
  const topics = extra.topics || [];
  const fileRows = [...facts.folders.map((name) => [name, 'folder']), ...facts.files.map((name) => [name, 'file'])]
    .map(([name, kind]) => `<div class="row"><span class="ico ${kind}">${icon(kind)}</span><span class="fname">${escapeHtml(name)}</span><span class="msg muted">${escapeHtml(facts.message)}</span><span class="when muted">now</span></div>`).join('');
  const tabs = [['README', 'book', true]];
  if (facts.conduct) tabs.push(['Code of conduct', 'conduct']);
  if (facts.contributing) tabs.push(['Contributing', 'people']);
  if (facts.license) tabs.push([facts.license.replace(/^./, (letter) => letter.toUpperCase()), 'law']);
  if (facts.security) tabs.push(['Security', 'shield']);
  const shownTabs = phone ? tabs.slice(0, 1) : tabs;
  const tabHtml = shownTabs.map(([label, glyph, on]) => `<span class="tab${on ? ' on' : ''}"><span class="muted">${icon(glyph)}</span>${escapeHtml(label)}</span>`).join('') + (phone && tabs.length > 1 ? '<span class="tab more muted">More &#9662;</span>' : '');
  const langs = facts.languages.slice(0, 6);
  const about = `<div class="side"><h2>About</h2>${extra.about ? `<p class="desc">${escapeHtml(extra.about)}</p>` : '<p class="desc muted"><i>No description, website, or topics provided.</i></p>'}
${extra.website ? `<p class="web">${icon('link')} <a><b>${escapeHtml(extra.website.replace(/^https?:\/\//, ''))}</b></a></p>` : ''}
${topics.length ? `<div class="topics">${topics.map((topic) => `<span class="topic">${escapeHtml(topic)}</span>`).join('')}</div>` : ''}
<div class="facts muted"><div>${icon('book')} Readme</div>${facts.license ? `<div>${icon('law')} ${escapeHtml(facts.license)}</div>` : ''}${facts.conduct ? `<div>${icon('conduct')} Code of conduct</div>` : ''}${facts.contributing ? `<div>${icon('people')} Contributing</div>` : ''}${facts.security ? `<div>${icon('shield')} Security policy</div>` : ''}<div>${icon('pulse')} Activity</div>
<div class="counts"><span>${icon('star')} <b>0</b> stars</span><span>${icon('eye')} <b>0</b> watching</span><span>${icon('fork')} <b>0</b> forks</span></div></div></div>`;
  const releases = facts.tags.length ? `<div class="side"><h2>Releases <span class="count">${facts.tags.length}</span></h2><div class="rel">${icon('tag')} <b>${escapeHtml(facts.tags[0])}</b> <span class="latest">Latest</span></div><div class="muted small">now</div></div>`
    : '<div class="side"><h2>Releases</h2><p class="muted small">No releases published</p></div>';
  const languages = langs.length ? `<div class="side"><h2>Languages</h2><div class="langbar">${langs.map((lang) => `<span style="background:${lang.color};width:${lang.percent}%"></span>`).join('')}</div><div class="langs">${langs.map((lang) => `<span><i style="background:${lang.color}"></i><b>${escapeHtml(lang.name)}</b> <span class="muted">${lang.percent}%</span></span>`).join('')}</div></div>` : '';
  const css = `.mk{height:${phone ? '52px' : '68px'};background:${c.mktg};display:flex;align-items:center;gap:16px;padding:0 ${phone ? '16px' : '32px'};${theme === 'light' ? `border-bottom:1px solid ${c.border};` : ''}}
.mk .logo{color:${c.fg};display:flex}.mk .grow{flex:1}.mk .in{font-size:14px;color:${c.fg}}.mk .up{font-size:14px;border:1px solid ${c.border};border-radius:6px;padding:3px 8px;color:${c.fg}}
.top{background:${c.inset};border-bottom:1px solid ${c.border};padding:${phone ? '16px 16px 0' : '16px 32px 0'}}
.crumb{display:flex;align-items:center;gap:8px;font-size:${phone ? '16px' : '14px'};height:32px}.crumb b{font-weight:600}.crumb .sep{color:${c.muted}}
.nav{display:flex;gap:${phone ? '4px' : '8px'};white-space:nowrap;overflow:hidden;height:48px;align-items:stretch}.nav span{padding:0 8px;display:flex;gap:8px;align-items:center;font-size:14px}.nav .on{box-shadow:inset 0 -2px #fd8c73;font-weight:600}
.head{padding:${phone ? '16px 16px 0' : '16px 32px'};display:flex;align-items:center;gap:8px;flex-wrap:wrap;min-height:69px}
.head .av{width:24px;height:24px;border-radius:6px;border:1px solid ${c.border};display:flex;align-items:center;justify-content:center;color:${c.fg}}
.head h1{font-size:20px;font-weight:600;margin:0}.pill{border:1px solid ${c.border};border-radius:2em;padding:0 7px;font-size:12px;font-weight:500;color:${c.muted};line-height:18px}
.acts{display:flex;gap:8px;${phone ? 'width:100%;margin:8px 0 16px;' : 'margin-left:auto;'}}.btn{border:1px solid ${c.border};background:${c.btn};border-radius:6px;padding:0 12px;height:28px;font-size:12px;font-weight:500;display:inline-flex;gap:6px;align-items:center;color:${c.fg}}
.btn .count{margin-left:2px}.btn.green{background:#238636;border-color:rgba(240,246,252,0.1);color:#fff;font-weight:600;height:32px;font-size:14px}.btn.big{height:32px;font-size:14px}
.cols{padding:${phone ? '0 16px 32px' : '0 32px 40px'};display:${phone ? 'block' : 'grid'};grid-template-columns:minmax(0,1fr) 272px;column-gap:40px}
.tools{display:flex;gap:8px;align-items:center;margin:${phone ? '16px 0' : '0 0 16px'}}.tools .grow{flex:1}.tools .n{display:${phone ? 'none' : 'inline-flex'};gap:4px;align-items:center;font-size:14px;padding:0 8px}.tools .n b{color:${c.fg}}
.goto{display:${phone ? 'none' : 'flex'};align-items:center;border:1px solid ${c.border};border-radius:6px;height:32px;width:200px;padding:0 12px;color:${c.muted};font-size:14px}
.list{border:1px solid ${c.border};border-radius:6px;overflow:hidden}
.commit{display:flex;gap:8px;align-items:center;padding:${phone ? '12px 16px' : '16px'};background:${c.subtle};border-bottom:1px solid ${c.border};font-size:14px}.commit .av{width:20px;height:20px;border-radius:50%;background:${c.border};flex:none}.commit .m{flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;display:${phone ? 'none' : 'block'}}.commit b{font-weight:600}.commit .cnt{margin-left:auto;white-space:nowrap}
.row{display:flex;align-items:center;height:${phone ? '40px' : '40.5px'};padding:0 16px;border-top:1px solid ${c.border};font-size:14px}.row:first-of-type{border-top:0}.row .ico{color:${c.muted};display:flex;margin-right:8px}.row .ico.folder{color:${c.folder}}
.row .fname{color:${c.fg};width:${phone ? 'auto' : '38%'};flex:${phone ? '1' : 'none'};white-space:nowrap;overflow:hidden;text-overflow:ellipsis;padding-right:16px}.row .msg{flex:1;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;display:${phone ? 'none' : 'block'};padding-right:16px}.row .when{width:${phone ? 'auto' : '120px'};text-align:right;white-space:nowrap}
.readme{border:1px solid ${c.border};border-radius:6px;margin-top:16px;${phone ? 'margin-left:-16px;margin-right:-16px;' : ''}}
.tabs{display:flex;gap:8px;padding:0 8px;height:48px;border-bottom:1px solid ${c.border};overflow:hidden;white-space:nowrap;align-items:stretch}.tab{padding:0 8px;display:flex;gap:8px;align-items:center;font-size:14px}.tab.on{font-weight:600;box-shadow:inset 0 -2px #fd8c73}.tab.more{margin-left:auto}
.markdown-body{padding:32px}
.side{padding:16px 0;border-top:1px solid ${c.border}}.side:first-child{border-top:0;padding-top:${phone ? '16px' : '0'}}.side h2{font-size:16px;font-weight:600;margin:0 0 12px;line-height:24px}
.desc{font-size:16px;line-height:24px;margin:12px 0}.web{margin:8px 0;font-size:14px;display:flex;gap:8px;align-items:center}.web a{color:${c.link}}
.topics{display:flex;flex-wrap:wrap;gap:4px;margin:12px 0}.topic{background:${c.topic};color:${c.link};border-radius:2em;padding:0 12px;font-size:12px;font-weight:600;line-height:25px}
.facts div{margin-top:8px;display:flex;gap:8px;align-items:center;font-size:14px}.facts b{color:${c.fg};font-weight:600}.counts{flex-wrap:wrap;gap:16px!important}.counts span{display:inline-flex;gap:6px;align-items:center}
.count{background:${c.badge};border-radius:2em;padding:0 6px;font-size:12px;font-weight:500;line-height:18px;color:${c.fg}}.rel{display:flex;gap:8px;align-items:center;font-size:14px}.rel svg{color:${c.green}}.latest{border:1px solid ${c.green};color:${c.green};border-radius:2em;padding:0 7px;font-size:12px;font-weight:500;line-height:18px}
.small{font-size:12px;margin:4px 0 0 24px}.side p.small{margin:0}
.langbar{display:flex;height:8px;border-radius:6px;overflow:hidden;gap:2px;margin-bottom:8px}.langbar span{display:block}.langs{display:flex;flex-wrap:wrap;gap:4px 16px;font-size:12px}.langs i{display:inline-block;width:8px;height:8px;border-radius:50%;margin-right:6px}.langs b{font-weight:600}
${phone ? `.aboutbox{border-bottom:1px solid ${c.border};margin:0 0 0}.aboutbox .side:not(:first-child){display:none}.hdiv{border-top:1px solid ${c.border};margin:0 16px}` : ''}`;
  const nav = phone ? ['Code', 'Issues', 'Pull requests'] : ['Code', 'Issues', 'Pull requests', 'Actions', 'Projects', 'Security', 'Insights'];
  const sidebar = `${about}${releases}${languages}`;
  const inner = `<div class="stand">Preview by github-butler. The README is GitHub's own rendering; the page around it is a stand-in drawn from the local repository.</div>
<div class="mk"><span class="logo">${icon('mark', 32)}</span><span class="grow"></span>${phone ? '' : '<span class="in">Sign in</span><span class="up">Sign up</span>'}</div>
<div class="top"><div class="crumb"><span>${escapeHtml(owner)}</span><span class="sep">/</span><b>${escapeHtml(repoName)}</b></div>
<div class="nav">${nav.map((label, index) => `<span class="${index ? '' : 'on'}">${index ? '' : icon('code')}${escapeHtml(label)}</span>`).join('')}</div></div>
<div class="head"><span class="av">${icon('repo')}</span><h1>${escapeHtml(repoName)}</h1><span class="pill">Public</span>
<div class="acts"><span class="btn">${icon('bell')} Notifications</span><span class="btn">${icon('fork')} Fork <span class="count">0</span></span><span class="btn">${icon('star')} Star <span class="count">0</span></span></div></div>
${phone ? `<div class="hdiv"></div><div class="cols"><div class="aboutbox">${about}</div>` : '<div class="cols"><div>'}
<div class="tools"><span class="btn big">${icon('branch')} ${escapeHtml(facts.branch)} &#9662;</span><span class="n muted">${icon('branch')} <b>1</b> Branch</span><span class="n muted">${icon('tag')} <b>${facts.tags.length}</b> Tag${facts.tags.length === 1 ? '' : 's'}</span><span class="grow"></span><span class="goto">Go to file</span><span class="btn green">${icon('code')} Code &#9662;</span></div>
<div class="list"><div class="commit"><span class="av"></span><b>${escapeHtml(facts.author)}</b><span class="m muted">${escapeHtml(facts.message)}</span><span class="cnt muted">${icon('pulse')} ${facts.count} Commit${facts.count === 1 ? '' : 's'}</span></div>${fileRows}</div>
<div class="readme"><div class="tabs">${tabHtml}</div><article class="markdown-body">${html}</article></div>
${phone ? `${releases}${languages}</div>` : `</div><div>${sidebar}</div></div>`}`;
  return shell(theme, fonts, '/', inner, css);
}

// ---------- the gallery ----------
export function galleryHtml({ slug, images, notes, created }) {
  const rows = images.map((image) => {
    const label = `${image.file} · ${image.page === 'repo' ? 'repository page' : 'file page'} · ${image.view} · ${image.theme}${image.parts > 1 ? ` · part ${image.part} of ${image.parts}` : ''}`;
    const shown = image.view === 'phone' ? 390 : Math.min(1280, image.width);
    return `<figure><figcaption>${escapeHtml(label)} <span>${image.width} x ${image.height} px</span></figcaption><a href="${escapeHtml(image.name)}"><img src="${escapeHtml(image.name)}" width="${shown}" alt="${escapeHtml(label)}" loading="lazy"></a></figure>`;
  }).join('\n');
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>GitHub preview of ${escapeHtml(slug)}</title>
<style>/* github-butler theme: espresso, cream headings, sand text, orange labels, the amber-orange-rust-maroon stripes. */
body{margin:0;background:#2b1d14;color:#c9b89c;font:14px/1.55 "DejaVu Sans",Verdana,"Bitstream Vera Sans",sans-serif}
.stripes{height:37px;background:linear-gradient(#e8a33c 0 7.5px,transparent 7.5px 10.5px,#d9752a 10.5px 17.5px,transparent 17.5px 20.5px,#b8462b 20.5px 27.5px,transparent 27.5px 30.5px,#793a29 30.5px 37px)}
header{padding:28px 24px 8px;max-width:1340px;margin:0 auto}.label{font:700 12px/1.4 "DejaVu Sans Mono",Consolas,Menlo,monospace;text-transform:uppercase;letter-spacing:.16em;color:#d9752a;margin:0 0 6px}
h1{font-size:24px;margin:0 0 12px;color:#f4e6c9}h1 b{color:#e8a33c}p,li{margin:4px 0}ul{padding-left:20px}a{color:#e8a33c}
.panel{background:#1c1310;border:1px solid #4a3525;border-radius:12px;padding:12px 16px;margin:12px 0}
main{display:flex;flex-wrap:wrap;gap:32px;align-items:flex-start;padding:16px 24px 48px;max-width:1340px;margin:0 auto}
figure{margin:0;max-width:100%}figcaption{font:700 11px/1.4 "DejaVu Sans Mono",Consolas,Menlo,monospace;text-transform:uppercase;letter-spacing:.08em;color:#d9752a;margin-bottom:6px}figcaption span{color:#c9b89c;margin-left:8px;font-weight:400}
img{display:block;max-width:100%;height:auto;border:1px solid #4a3525;border-radius:6px}</style></head><body><div class="stripes"></div>
<header><p class="label">github-butler preview</p><h1>${escapeHtml(slug)}</h1>
<div class="panel"><p>${escapeHtml(FIDELITY.github)}</p><p>${escapeHtml(FIDELITY.styles)}</p><p>${escapeHtml(FIDELITY.standin)}</p></div>
${notes.length ? `<p class="label">Notes</p><ul>${notes.map((note) => `<li>${escapeHtml(note)}</li>`).join('')}</ul>` : ''}
<p>Made ${escapeHtml(created)} by github-butler preview.mjs ${VERSION}. Click an image for full size.</p></header>
<main>
${rows}
</main></body></html>`;
}

export function pngSize(buffer) {
  if (buffer.length < 24 || buffer.readUInt32BE(0) !== 0x89504e47) return null;
  return { width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20) };
}

// ---------- local server: generated pages, the repository's own files, and the Windows font files ----------
const TYPES = { '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript', '.mjs': 'text/javascript', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp', '.avif': 'image/avif', '.ico': 'image/x-icon', '.ttf': 'font/ttf', '.woff2': 'font/woff2', '.mp4': 'video/mp4', '.webm': 'video/webm', '.md': 'text/plain; charset=utf-8' };
function serve(root, pages, fonts, published) {
  const server = http.createServer((req, res) => {
    let rel = '';
    try { rel = decodeURIComponent(req.url.split('?')[0].split('#')[0]); } catch { rel = ''; }
    if (pages.has(rel)) { res.writeHead(200, { 'Content-Type': TYPES['.html'], 'Cache-Control': 'no-store' }); res.end(pages.get(rel)); return; }
    const font = /^\/__preview\/font\/([\w.]+)$/.exec(rel);
    // Only files that would be published are served, matched with exact case as on GitHub. That also keeps
    // .git (in any spelling) and ignored files out of the page.
    const wanted = path.posix.normalize('/' + rel).slice(1);
    const file = font ? (WINDOWS_FONTS[font[1]] && fonts.windows ? path.join(fonts.dir, font[1]) : '') : published.has(wanted) ? path.join(root, ...wanted.split('/')) : '';
    if (!file || !fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.writeHead(404); res.end('not found'); return; }
    res.writeHead(200, { 'Content-Type': TYPES[path.extname(file).toLowerCase()] || 'application/octet-stream', 'Cache-Control': 'no-store' });
    fs.createReadStream(file).pipe(res);
  });
  return new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', () => resolve(server)); });
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// ---------- main ----------
export async function main(argv = process.argv.slice(2)) {
  if (argv.includes('--help') || argv.includes('-h')) {
    const head = fs.readFileSync(new URL(import.meta.url), 'utf8').split('\n').slice(1).join('\n').split(/\n(?!\/\/)/)[0].split('\n').map((line) => line.replace(/^\/\/ ?/, ''));
    console.log(head.join('\n'));
    return 0;
  }
  let o;
  try { o = parseArgs(argv); } catch (error) {
    if (!(error instanceof UsageError)) throw error;
    console.error(`${error.message}\n${USAGE}\nRun with --help for every option.`);
    return 2;
  }
  const { root } = o;
  if (!fs.existsSync(root) || !fs.statSync(root).isDirectory()) { console.error(`${root} is not a folder.`); return 2; }
  const readme = findReadme(root);
  const files = o.files.length ? o.files.map((file) => file.replace(/\\/g, '/')) : [readme || 'README.md'];
  for (const file of files) if (!fs.existsSync(path.join(root, file))) { console.error(`${file} was not found in ${root}.`); return 2; }
  const git = (...args) => { const run = spawnSync('git', ['-c', 'safe.directory=*', '-C', root, ...args], { encoding: 'utf8' }); return run.status === 0 ? run.stdout.trim() : ''; };
  const slug = o.slug || slugFromRemote(git('remote', 'get-url', 'origin')) || `owner/${path.basename(root)}`;
  const outDir = path.resolve(o.out || fs.mkdtempSync(path.join(os.tmpdir(), 'github-preview-')));
  if (outDir === root || outDir.startsWith(root + path.sep)) {
    // Allowed (README images are made this way), but the images will show in the next preview's file list.
    if (!git('check-ignore', '-q', path.relative(root, outDir) || '.') && git('rev-parse', '--git-dir')) console.log(`note ${path.relative(root, outDir)}: the output folder is inside the repository and not ignored; its images will be published unless you commit them on purpose`);
  }
  fs.mkdirSync(outDir, { recursive: true });
  const browser = findBrowser();
  if (!browser) { console.error('No Chrome, Chromium or Edge was found. Set BROWSER_PATH to the browser program.'); return 1; }

  const notes = [];
  const note = (file, text) => { const line = `${file}: ${text}`; if (!notes.includes(line)) notes.push(line); };
  const fonts = fontSetup();
  note('all', fonts.note);
  const results = [];
  const pages = new Map();
  let server = null;
  let chrome = null;
  let profile = '';
  let failed = false;
  try {
    let titles = null;
    const rendered = new Map();
    for (const file of files) {
      const source = fs.readFileSync(path.join(root, file), 'utf8');
      const front = frontMatter(source);
      const text = front.body;
      let html = front.table + renderWithGh(text, 'markdown', slug);
      if (front.table) note(file, 'has YAML front matter: github.com shows it as a table; this preview draws that table itself (only the table, the rest is GitHub\'s rendering)');
      if (/\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\]/i.test(html) && !titles) titles = alertTitlesFrom(renderWithGh(ALERT_TYPES.map((name) => `> [!${name}]\n> x`).join('\n\n'), 'gfm', slug));
      html = addTaskBoxes(addAlerts(html, titles || {}));
      for (const text2 of contentNotes(text)) note(file, text2);
      const badges = ciBadges(html, root, o.ciStandin);
      if (badges.note) note(file, badges.note);
      rendered.set(file, badges.html);
    }
    const facts = repoFacts(root, slug.split('/')[0]);
    server = await serve(root, pages, fonts, new Set(facts.names));
    const origin = `http://127.0.0.1:${server.address().port}`;
    profile = fs.mkdtempSync(path.join(os.tmpdir(), 'github-butler-profile-'));
    chrome = launch(browser, profile);
    const interrupted = () => { try { chrome.child.kill(); } catch { /* gone */ } try { fs.rmSync(profile, { recursive: true, force: true }); } catch { /* temp */ } process.exit(130); };
    process.once('SIGINT', interrupted);
    process.once('SIGTERM', interrupted);
    const { send } = chrome;
    const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
    const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
    const page = (method, params) => send(method, params, sessionId);
    const evaluate = async (expression) => {
      const answer = await page('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
      if (answer.exceptionDetails) throw new Error(answer.exceptionDetails.text || 'the page threw an error');
      return answer.result.value;
    };
    await page('Page.enable');
    let number = 0;
    const viewList = o.views.flatMap((name) => (name === 'desktop' && o.hidpi ? [[name, { ...VIEWS.desktop, scale: 2 }]] : [[name, VIEWS[name]]]));
    for (const file of files) {
      const kind = o.page === 'auto' ? (file === readme ? 'repo' : 'file') : o.page;
      if (kind === 'repo' && facts.licenseFile) note('repo page', facts.license === 'View license' ? 'the license text was not recognised as a standard license; GitHub will probably show "View license"' : `the license label "${facts.license}" is a guess from the text; GitHub compares the whole file`);
      if (kind === 'repo' && facts.languages.length) note('repo page', 'the Languages bar is estimated from file extensions; GitHub Linguist decides the real one after the push');
      for (const theme of o.themes) {
        for (const [name, view] of viewList) {
          const html = kind === 'repo'
            ? repoPage(theme, view, file, rendered.get(file), fonts, slug, facts, { about: o.about, website: o.website, topics: o.topicList })
            : filePage(theme, view, file, rendered.get(file), fonts, slug);
          const route = `/__preview/page-${++number}.html`;
          pages.set(route, html);
          await page('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: theme }] });
          await page('Emulation.setDeviceMetricsOverride', { width: view.width, height: view.height, deviceScaleFactor: view.scale, mobile: view.mobile });
          const gone = await page('Page.navigate', { url: origin + route });
          if (gone.errorText) throw new Error(`${route}: ${gone.errorText}`);
          const until = Date.now() + 30000;
          for (;;) {
            let ready = false;
            try { ready = await evaluate(`location.pathname === ${JSON.stringify(route)} && document.readyState === 'complete' && [...document.images].every((image) => image.complete)`); } catch { /* still loading */ }
            if (ready || Date.now() > until) break;
            await sleep(100);
          }
          const report = await evaluate(`(async () => {
            try { await document.fonts.ready; } catch (error) {}
            await Promise.all([...document.images].map((image) => image.decode ? image.decode().catch(() => {}) : 0));
            const body = document.querySelector('.markdown-body');
            const sheet = document.querySelector('link[rel=stylesheet]');
            const styled = !!(body && sheet && sheet.sheet && getComputedStyle(body).lineHeight !== 'normal');
            const broken = [...document.images].filter((image) => !image.naturalWidth).map((image) => image.getAttribute('src'));
            const wide = [];
            const limit = document.documentElement.clientWidth;
            if (document.documentElement.scrollWidth > limit) for (const el of document.body.querySelectorAll('*')) { const box = el.getBoundingClientRect(); if (box.right > limit + 1 && !el.closest('pre') && !el.closest('table')) { wide.push(el.tagName.toLowerCase() + (el.getAttribute('src') ? ' ' + el.getAttribute('src') : el.className ? '.' + String(el.className).split(' ')[0] : '')); if (wide.length > 4) break; } }
            const content = Math.ceil(document.body.getBoundingClientRect().bottom + window.scrollY);
            const scrolls = [...document.querySelectorAll('.markdown-body table, .markdown-body pre')].filter((el) => el.scrollWidth > el.clientWidth + 1).length;
            return { width: document.documentElement.scrollWidth, height: Math.max(200, Math.min(content, Math.ceil(document.documentElement.scrollHeight))), view: limit, styled, broken, wide, scrolls };
          })()`);
          if (!report.styled) note(file, "the Markdown stylesheet did not load (no network?); the image is not a fair preview");
          for (const src of report.broken) {
            if (/\/workflows\/[^/]+\/badge\.svg/.test(src)) note(file, 'the workflow status badge did not load: it is a broken image until the repository exists, is visible to the viewer and the workflow has run (use --ci-standin to draw a labelled stand-in)');
            else note(file, `image did not load: ${src}`);
          }
          if (report.scrolls && view.mobile) note(file, `${name}: ${report.scrolls} table${report.scrolls === 1 ? ' or code block is' : 's or code blocks are'} wider than the screen; visitors have to scroll ${report.scrolls === 1 ? 'it' : 'them'} sideways (consider fewer columns or shorter lines)`);
          if (report.width > report.view) note(file, `${name}: the page is ${report.width} px wide in a ${report.view} px window${report.wide.length ? ' (' + report.wide.join(', ') + ')' : ''}; on GitHub it would scroll sideways or be cut off`);
          const slugName = file.replace(/[\\/]/g, '-').replace(/\.(md|markdown)$/i, '');
          const stem = `${slugName}-${kind === 'repo' ? 'repo-' : ''}${name}${o.hidpi && name === 'desktop' ? '@2x' : ''}${o.themes.length > 1 ? '-' + theme : ''}`;
          if (o.keepHtml) fs.writeFileSync(path.join(outDir, stem + '.html'), html);
          const fullHeight = o.crop ? Math.min(o.crop, report.height) : report.height;
          // A browser cannot draw one image taller than about 16,000 pixels, so a long page comes out in parts.
          // Each part after the first repeats the last 40 CSS px of the one before, within the --max-pixels limit.
          const parts = Math.ceil(fullHeight / (Math.floor(o.maxPixels / view.scale) - 40));
          const partHeight = Math.ceil(fullHeight / parts);
          // Parts overlap by 40 CSS px, so a line cut at the bottom of one part is whole at the top of the next.
          for (let part = 0; part < parts; part++) {
            const top = Math.max(0, part * partHeight - (part ? 40 : 0));
            const height = Math.min(partHeight + (part ? 40 : 0), fullHeight - top);
            const name2 = parts > 1 ? `${stem}-part${part + 1}of${parts}.png` : `${stem}.png`;
            const shot = await page('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true, clip: { x: 0, y: top, width: view.width, height, scale: 1 } });
            const data = Buffer.from(shot.data, 'base64');
            fs.writeFileSync(path.join(outDir, name2), data);
            const pixels = pngSize(data);
            if (pixels.width !== view.width * view.scale) note(file, `${name}: the image is ${pixels.width} px wide, expected ${view.width * view.scale}`);
            results.push({ file, page: kind, view: name, theme, part: part + 1, parts, name: name2, image: path.join(outDir, name2), width: pixels.width, height: pixels.height, pageWidth: report.width, windowWidth: report.view });
            console.log(`ok   ${name2}  ${pixels.width} x ${pixels.height}`);
          }
          pages.delete(route);
        }
      }
    }
  } catch (error) { failed = true; console.error(`FAIL ${error.message}`); }
  if (chrome) {
    try { await Promise.race([chrome.send('Browser.close'), sleep(3000)]); } catch { /* already gone */ }
    await sleep(300);
    if (chrome.child.exitCode === null) chrome.child.kill();
  }
  if (server) { if (server.closeAllConnections) server.closeAllConnections(); server.close(); }
  if (profile) { await sleep(300); try { fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch { /* in the temp folder; the browser may still hold a file */ } }
  console.log(FIDELITY.github);
  console.log(FIDELITY.styles);
  console.log(FIDELITY.standin);
  for (const line of notes) console.log(`note ${line}`);
  let gallery = '';
  if (o.gallery && results.length) {
    gallery = path.join(outDir, 'index.html');
    fs.writeFileSync(gallery, galleryHtml({ slug, images: results, notes, created: new Date().toISOString().slice(0, 16).replace('T', ' ') + ' UTC' }));
    console.log(`Gallery: ${gallery}`);
  }
  console.log(`Images are in ${outDir}`);
  if (o.json) console.log(JSON.stringify({ ok: !failed, slug, out: outDir, gallery, images: results, notes }));
  return failed ? 1 : 0;
}

export function isDirectRun(meta = import.meta.url, entry = process.argv[1]) {
  if (!entry) return false;
  try { return pathToFileURL(fs.realpathSync(entry)).href.toLowerCase() === meta.toLowerCase(); } catch { return false; }
}

// Exit explicitly: the browser's pipes can keep Node alive for a while after the browser has closed.
if (isDirectRun()) process.exit(await main());
