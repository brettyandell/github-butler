#!/usr/bin/env node
// github-butler scan: checks every file a first push would publish, and the commit history, for private
// data, secrets, AI-authorship credits, wrong names and other things that should not go public.
//
//   node scan.mjs <repo folder> [--config <file>]... [--expect-author "Name <email>"] [--text-file <file>]... [--no-history] [--strict] [--json]
//
// Files checked: what "git add -A" would publish (tracked files plus new files .gitignore does not
// exclude). Outside a git repository, every file under the folder except .git and node_modules.
// History: every commit message and author/committer identity reachable from HEAD, every annotated tag's
// message and tagger, and files that earlier commits contained but HEAD no longer has (they are published
// with the history). --text-file <file> also checks text that will be published elsewhere (release notes,
// About text).
//
// Configuration (all optional), merged in this order:
//   <repo>/.butler-scan.json   committed with the project: allow rules and public project patterns
//   --config <file>            kept OUTSIDE the repository: the owner's private patterns (name, email,
//                              home folder, machine name, real data). Never commit this file.
//   GITHUB_BUTLER_SCAN_CONFIG  the same as --config, from the environment
// Format: { "patterns": [{ "id", "pattern", "flags", "severity", "message" }],
//           "names": [{ "wrong": "MyProject", "right": "my-project" }],
//           "allow": [{ "rule": "ai-credit", "path": "docs/**", "text": "optional substring" }],
//           "expectAuthor": "login <login@users.noreply.github.com>" }
// A line can also carry "butler-scan: allow <rule>" (in a comment) to allow that named rule on that line.
// A marker never allows the secret rule, and markers are ignored in commit and tag text.
//
// Exit code: 1 when any error is found (or any warning with --strict), 0 otherwise, 2 for bad usage.
// Nothing is sent anywhere; the scan runs locally.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

// Each built-in rule: id, severity, a regular expression, and what it means. Patterns that would match
// these very definitions carry the allow marker on their own line.
export const BUILTIN = [
  // Secrets and tokens.
  { id: 'secret', severity: 'error', pattern: /-----BEGIN [A-Z ]*PRIVATE KEY-----/, message: 'a private key' }, // butler-scan: allow secret
  { id: 'secret', severity: 'error', pattern: /\bAKIA[0-9A-Z]{16}\b/, message: 'an AWS access key id' },
  { id: 'secret', severity: 'error', pattern: /\bgh[pousr]_[A-Za-z0-9]{36,}\b/, message: 'a GitHub token' },
  { id: 'secret', severity: 'error', pattern: /\bgithub_pat_[A-Za-z0-9_]{40,}\b/, message: 'a GitHub fine-grained token' },
  { id: 'secret', severity: 'error', pattern: /\bxox[abprs]-[A-Za-z0-9-]{10,}\b/, message: 'a Slack token' },
  { id: 'secret', severity: 'error', pattern: /\bsk-ant-[A-Za-z0-9_-]{20,}\b/, message: 'an Anthropic API key' },
  { id: 'secret', severity: 'error', pattern: /\bsk-(proj-)?[A-Za-z0-9_-]{32,}\b/, message: 'an OpenAI-style API key' },
  { id: 'secret', severity: 'error', pattern: /\bAIza[0-9A-Za-z_-]{35}\b/, message: 'a Google API key' },
  { id: 'secret', severity: 'warn', pattern: /\b(api[_-]?key|secret|token|passw(or)?d)\b\s*[:=]\s*["'][^"'\s<>{}$]{12,}["']/i, message: 'what looks like a hard-coded credential' },
  // AI authorship credits (the owner's rule: no AI is credited as author, co-author, builder or generator).
  { id: 'ai-credit', severity: 'error', pattern: /co-authored-by:/i, message: 'a Co-Authored-By trailer' }, // butler-scan: allow ai-credit
  { id: 'ai-credit', severity: 'error', pattern: /generated with \[?claude/i, message: 'a "Generated with Claude" credit' }, // butler-scan: allow ai-credit
  { id: 'ai-credit', severity: 'error', pattern: /noreply@anthropic\.com|claude\.com\/claude-code/i, message: 'an AI tool attribution address' }, // butler-scan: allow ai-credit
  { id: 'ai-credit', severity: 'warn', pattern: /\b(generated|written|built|created|made|authored|developed|produced|co-written|assisted)\s+(entirely\s+|largely\s+|mostly\s+)?(by|with|using)\s+(the\s+help\s+of\s+)?(claude( code)?|chatgpt|copilot|gemini|an? (ai|llm|language model)|ai)\b|\bwith the help of (claude|chatgpt|copilot|gemini|an? (ai|llm)|ai)\b/i, message: 'wording that credits an AI with the work' }, // butler-scan: allow ai-credit
  { id: 'ai-credit', severity: 'error', pattern: /("(author|authors|contributors|maintainers)"|^\s*(author|authors|maintainer)\s*:)[^\n]{0,120}\b(claude|anthropic|chatgpt|openai|copilot|gemini)\b/i, message: 'an AI named in an author or contributors field' }, // butler-scan: allow ai-credit
  // Local paths that name a person or a machine.
  { id: 'local-path', severity: 'error', pattern: /\b[A-Za-z]:[\\/]+Users[\\/]+(?!<|\{|%|\$|USERNAME\b|you\b|name\b|user\b|Public\b|Default\b|runneradmin\b|\.\.\.)[^\\/\s"'`<>|]+/i, message: 'a Windows home folder path' },
  { id: 'local-path', severity: 'error', pattern: /(^|[\s"'`(=:>])\/(Users|home)\/(?!<|\{|\$|you\b|user\b|name\b|runner\b|USERNAME\b|Shared\b|\.\.\.)[A-Za-z0-9._-]+(\/|\b)/, message: 'a macOS or Linux home folder path' },
  { id: 'local-path', severity: 'error', pattern: /(^|[\s"'`(=:>])\/(mnt\/)?[a-z]\/Users\/(?!<|\{|\$|you\b|user\b|name\b|\.\.\.)[^\/\s"'`<]+/i, message: 'a Git Bash or WSL path into a Windows home folder' },
  { id: 'local-path', severity: 'warn', pattern: /(^|[\s"'`(=])\/(mnt\/)?[a-z]\/Projects\//i, message: 'a Git Bash or WSL path into a local folder' },
  // Leftovers.
  { id: 'conflict', severity: 'error', pattern: /^(<{7}|>{7}) /, message: 'a merge conflict marker' },
];
export const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
const EMAIL_OK = /@(users\.noreply\.github\.com|example\.(com|org|net)|noreply\.github\.com)$|^(noreply|no-reply|security|support|git|user|you|name|someone|login)@/i;
const BUILTIN_IDS = new Set([...BUILTIN.map((rule) => rule.id), 'email', 'file-name', 'leftover', 'png-metadata', 'exec-bit', 'large-file']);
const PNG_OK = new Set(['IHDR', 'PLTE', 'IDAT', 'IEND', 'tRNS', 'gAMA', 'cHRM', 'sRGB', 'iCCP', 'sBIT', 'pHYs', 'bKGD']);

export function globToRegExp(glob) {
  let out = '';
  for (let i = 0; i < glob.length; i++) {
    const ch = glob[i];
    if (ch === '*' && glob[i + 1] === '*') { out += '.*'; i++; if (glob[i + 1] === '/') i++; }
    else if (ch === '*') out += '[^/]*';
    else if (ch === '?') out += '[^/]';
    else out += ch.replace(/[.+^${}()|[\]\\]/g, '\\$&');
  }
  return new RegExp(`^${out}$`, 'i');
}

export function loadConfig(files) {
  const config = { patterns: [], names: [], allow: [], expectAuthor: '' };
  for (const file of files) {
    if (!file || !fs.existsSync(file)) continue;
    let data;
    try { data = JSON.parse(fs.readFileSync(file, 'utf8')); } catch (error) { throw new Error(`${file} is not valid JSON: ${error.message}`); }
    for (const item of data.patterns || []) {
      if (!item.pattern) continue;
      config.patterns.push({ id: item.id || 'custom', severity: item.severity === 'warn' ? 'warn' : 'error', pattern: new RegExp(item.pattern, (item.flags || '').replace(/g/g, '')), message: item.message || `matches ${item.pattern}`, privateText: Boolean(item.private) });
    }
    for (const item of data.names || []) if (item.wrong) config.names.push({ id: 'name', severity: 'error', pattern: new RegExp(item.wrong.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')), message: `the spelling "${item.wrong}"${item.right ? ` (use "${item.right}")` : ''}` });
    // An allow entry must name its rule: an entry without one (or with "*") would silence the whole scan.
    for (const item of data.allow || []) {
      if (!item.rule || item.rule === '*') { process.stderr.write(`${file}: an allow entry without a "rule" was ignored\n`); continue; }
      config.allow.push({ rule: item.rule, path: item.path ? globToRegExp(item.path) : null, text: item.text || '' });
    }
    if (data.expectAuthor) config.expectAuthor = data.expectAuthor;
  }
  return config;
}

export function allowed(config, rule, file, line, { markers = true } = {}) {
  // The allow file has to quote the text it allows, and those quotes are published, so they must be sample
  // text. Each quote is allowed only for the built-in rule its own entry names, never for secrets or private patterns.
  if (markers && file === '.butler-scan.json' && /"text"\s*:/.test(line)) {
    const named = /"rule"\s*:\s*"([\w-]+)"/.exec(line);
    if (named && named[1] === rule && rule !== 'secret' && BUILTIN_IDS.has(rule)) return true;
  }
  const marker = markers && /butler-scan:\s*allow\b([^\n]*)/.exec(line);
  if (marker && rule !== 'secret') {
    const named = marker[1].trim().split(/[\s,]+/).filter((word) => /^[\w-]+$/.test(word) && word !== '-->');
    if (named.includes(rule)) return true;
  }
  return config.allow.some((entry) => entry.rule === rule && (!entry.path || entry.path.test(file)) && (!entry.text || line.includes(entry.text)));
}

const redact = (rule, text) => (rule === 'secret' ? text.slice(0, 6) + '…' : text);

// Checks the text of one file; returns findings.
export function scanText(file, text, config, { rules = BUILTIN, markers = true } = {}) {
  const findings = [];
  const all = [...rules, ...config.patterns, ...config.names];
  const markdown = /\.(md|markdown)$/i.test(file);
  // Very long lines (minified files) are checked in overlapping 20,000-character windows.
  const lines = [];
  text.split(/\r?\n/).forEach((line, index) => {
    if (line.length <= 20000) { lines.push([line, index]); return; }
    for (let at = 0; at < line.length; at += 19800) lines.push([line.slice(at, at + 20000), index]);
  });
  const seen = new Set();
  for (const [line, index] of lines) {
    // In Markdown, an AI-credit phrase inside `inline code` is being discussed, not credited.
    const prose = markdown ? line.replace(/(`+)[^`]*?\1/g, (code) => ' '.repeat(code.length)) : line;
    for (const rule of all) {
      const hit = rule.pattern.exec(line);
      if (!hit || allowed(config, rule.id, file, line, { markers })) continue;
      if (rule.id === 'ai-credit' && markdown && !rule.pattern.test(prose)) continue;
      const key = `${rule.id}:${index}:${hit[0]}`;
      if (seen.has(key)) continue;
      seen.add(key);
      findings.push({ rule: rule.id, severity: rule.severity, file, line: index + 1, message: rule.message, match: rule.privateText ? '(private pattern)' : redact(rule.id, hit[0].trim()).slice(0, 80) });
    }
    for (const found of line.matchAll(EMAIL)) {
      const address = found[0];
      if (EMAIL_OK.test(address) || /\.(png|svg|jpg|gif|webp)$/i.test(address) || allowed(config, 'email', file, line, { markers }) || seen.has(`email:${index}:${address}`)) continue;
      seen.add(`email:${index}:${address}`);
      findings.push({ rule: 'email', severity: 'warn', file, line: index + 1, message: 'an email address (use the GitHub noreply address, or a public contact you mean to publish)', match: address });
    }
  }
  return findings;
}

// PNG files: text, EXIF and time chunks can carry names, paths and software names.
export function pngChunks(buffer) {
  if (buffer.length < 8 || buffer.readUInt32BE(0) !== 0x89504e47) return null;
  const chunks = [];
  for (let at = 8; at + 8 <= buffer.length;) {
    const length = buffer.readUInt32BE(at);
    chunks.push(buffer.toString('latin1', at + 4, at + 8));
    at += 12 + length;
  }
  return chunks;
}

// Text of a file, or null for binary data. UTF-16 files (with a byte-order mark) are decoded instead of skipped.
export function decodeText(data) {
  if (data[0] === 0xff && data[1] === 0xfe) return data.subarray(2).toString('utf16le');
  if (data[0] === 0xfe && data[1] === 0xff) { const copy = Buffer.from(data.subarray(2, 2 + ((data.length - 2) & ~1))); copy.swap16(); return copy.toString('utf16le'); }
  if (data.subarray(0, 8000).includes(0)) return null;
  return data.toString('utf8');
}

export function publishedFiles(root) {
  const run = spawnSync('git', ['-c', 'safe.directory=*', '-C', root, 'ls-files', '-z', '--cached', '--others', '--exclude-standard'], { encoding: 'utf8', maxBuffer: 1 << 28 });
  if (run.status === 0) return { git: true, files: run.stdout.split('\0').filter(Boolean).filter((name) => fs.existsSync(path.join(root, name))) };
  const files = [];
  const walk = (dir) => {
    for (const entry of fs.readdirSync(path.join(root, dir), { withFileTypes: true })) {
      if (['.git', 'node_modules'].includes(entry.name)) continue;
      const rel = dir ? `${dir}/${entry.name}` : entry.name;
      if (entry.isDirectory()) walk(rel); else if (entry.isFile()) files.push(rel);
    }
  };
  walk('');
  return { git: false, files };
}

export function scanRepo(root, config, { history = true } = {}) {
  const findings = [];
  const { git, files } = publishedFiles(root);
  const modes = new Map();
  if (git) {
    const staged = spawnSync('git', ['-c', 'safe.directory=*', '-C', root, 'ls-files', '-s', '-z'], { encoding: 'utf8', maxBuffer: 1 << 28 });
    for (const entry of staged.stdout.split('\0').filter(Boolean)) { const [meta, name] = entry.split('\t'); modes.set(name, meta.split(' ')[0]); }
  }
  for (const file of files) {
    const base = path.posix.basename(file);
    if (/^claude\.md$/i.test(base) && !allowed(config, 'file-name', file, '')) findings.push({ rule: 'file-name', severity: 'error', file, line: 0, message: 'a file named claude.md: Claude Code loads it as instructions on case-insensitive file systems; rename it', match: base });
    if (/\s/.test(file)) findings.push({ rule: 'file-name', severity: 'warn', file, line: 0, message: 'a space in a file or folder name (breaks unquoted commands and some links)', match: file });
    if (/(^|\/)(node_modules|dist|build|out)\/|(^|\/)\.env(\.(?!example$|sample$|template$)[^/]*)?$|\.(log|bak|orig|swp|tmp)$|(^|\/)(\.DS_Store|Thumbs\.db|desktop\.ini)$/.test(file) && !allowed(config, 'leftover', file, '')) findings.push({ rule: 'leftover', severity: 'error', file, line: 0, message: 'build output, an environment file or an editor/OS leftover would be published; add it to .gitignore', match: base });
    if (/\.(sh|bash)$/.test(file) && git) {
      const mode = modes.get(file);
      if (mode !== '100755') findings.push({ rule: 'exec-bit', severity: 'error', file, line: 0, message: mode ? `the script is ${mode} in git; run: git add --chmod=+x ${file}` : `the script is not staged yet; add it with: git add --chmod=+x ${file}`, match: mode || 'untracked' });
    }
    const full = path.join(root, file);
    let stat;
    try { stat = fs.statSync(full); } catch { continue; }
    if (stat.size > 50 * 1024 * 1024) findings.push({ rule: 'large-file', severity: 'error', file, line: 0, message: 'over 50 MB: GitHub warns at 50 MB and refuses files over 100 MB', match: `${Math.round(stat.size / 1048576)} MB` });
    else if (stat.size > 5 * 1024 * 1024) findings.push({ rule: 'large-file', severity: 'warn', file, line: 0, message: 'over 5 MB: consider a release asset instead', match: `${Math.round(stat.size / 1048576)} MB` });
    if (stat.size > 20 * 1024 * 1024) continue;
    const data = fs.readFileSync(full);
    const chunks = pngChunks(data);
    if (chunks) {
      const extra = [...new Set(chunks.filter((chunk) => !PNG_OK.has(chunk)))];
      if (extra.length && !allowed(config, 'png-metadata', file, '')) findings.push({ rule: 'png-metadata', severity: 'warn', file, line: 0, message: 'PNG metadata chunks (can hold names, paths, software); strip to IHDR/IDAT/IEND', match: extra.join(',') });
      continue;
    }
    const text = decodeText(data);
    if (text === null) continue;
    findings.push(...scanText(file, text, config));
  }
  if (git && history) {
    const log = spawnSync('git', ['-c', 'safe.directory=*', '-C', root, 'log', '--format=%H%x1f%an <%ae>%x1f%cn <%ce>%x1f%B%x1e'], { encoding: 'utf8', maxBuffer: 1 << 28 });
    if (log.status === 0) {
      for (const record of log.stdout.split('\x1e').map((item) => item.trim()).filter(Boolean)) {
        const [sha, author, committer, body] = record.split('\x1f');
        const where = `commit ${sha.slice(0, 7)}`;
        for (const found of scanText(where, `${body}`, config, { markers: false })) findings.push({ ...found, line: 0 });
        for (const who of new Set([author, committer])) {
          if (config.expectAuthor && who !== config.expectAuthor) findings.push({ rule: 'identity', severity: 'error', file: where, line: 0, message: `author or committer is not ${config.expectAuthor}`, match: who });
          else if (!config.expectAuthor && !/@users\.noreply\.github\.com>$/.test(who)) findings.push({ rule: 'identity', severity: 'warn', file: where, line: 0, message: 'author or committer is not a GitHub noreply address (it becomes public with the commit)', match: who });
          for (const found of scanText(where, who, config, { markers: false })) if (found.rule !== 'email') findings.push({ ...found, line: 0 });
        }
      }
    }
  }
  if (git && history) {
    const gitRun = (args, options = {}) => spawnSync('git', ['-c', 'safe.directory=*', '-C', root, ...args], { maxBuffer: 1 << 28, ...options });
    // Annotated tags: their message and tagger are published with the tag.
    const tags = gitRun(['for-each-ref', 'refs/tags', '--format=%(refname:short)%1f%(taggername) %(taggeremail)%1f%(contents)%1e'], { encoding: 'utf8' });
    for (const record of (tags.stdout || '').split('\x1e').map((item) => item.replace(/^\s+/, '')).filter(Boolean)) {
      const [name, tagger, body] = record.split('\x1f');
      if (!tagger || !tagger.trim()) continue;
      const where = `tag ${name}`;
      for (const found of scanText(where, body || '', config, { markers: false })) findings.push({ ...found, line: 0 });
      const who = tagger.trim();
      if (config.expectAuthor && who !== config.expectAuthor) findings.push({ rule: 'identity', severity: 'error', file: where, line: 0, message: `tagger is not ${config.expectAuthor}`, match: who });
      for (const found of scanText(where, who, config, { markers: false })) if (found.rule !== 'email') findings.push({ ...found, line: 0 });
    }
    // Files that earlier commits contained but HEAD does not: anyone can read them in the history.
    const head = new Set((gitRun(['ls-tree', '-r', 'HEAD'], { encoding: 'utf8' }).stdout || '').split('\n').map((line) => line.split(/\s+/)[2]).filter(Boolean));
    const objects = (gitRun(['rev-list', '--objects', 'HEAD'], { encoding: 'utf8' }).stdout || '').split('\n').map((line) => line.trim()).filter((line) => line.includes(' '));
    const old = new Map();
    for (const line of objects) { const cut = line.indexOf(' '); const sha = line.slice(0, cut); if (!head.has(sha) && !old.has(sha)) old.set(sha, line.slice(cut + 1)); }
    if (old.size) {
      const batch = gitRun(['cat-file', '--batch'], { input: [...old.keys()].join('\n') + '\n' });
      const out = batch.stdout || Buffer.alloc(0);
      for (let at = 0; at < out.length;) {
        const end = out.indexOf(10, at);
        if (end < 0) break;
        const [sha, type, size] = out.toString('latin1', at, end).split(' ');
        const length = Number(size) || 0;
        const body = out.subarray(end + 1, end + 1 + length);
        at = end + 1 + length + 1;
        if (type !== 'blob') continue;
        if (length > 2 * 1024 * 1024) { findings.push({ rule: 'large-file', severity: 'warn', file: `history ${old.get(sha)} (${sha.slice(0, 7)})`, line: 0, message: 'a file over 2 MB in an earlier commit was not scanned; check it by hand', match: `${Math.round(length / 1048576)} MB` }); continue; }
        const text = decodeText(body);
        if (text === null) continue;
        const file = old.get(sha);
        for (const found of scanText(file, text, config)) findings.push({ ...found, file: `history ${file} (${sha.slice(0, 7)})`, message: `${found.message} (in an earlier commit; rewrite the history before publishing)` });
      }
    }
  }
  return { files: files.length, git, findings };
}

export function main(argv = process.argv.slice(2)) {
  if (argv.includes('--help') || argv.includes('-h')) {
    console.log(fs.readFileSync(new URL(import.meta.url), 'utf8').split('\n').slice(1).join('\n').split(/\n(?!\/\/)/)[0].split('\n').map((line) => line.replace(/^\/\/ ?/, '')).join('\n'));
    return 0;
  }
  const args = [...argv];
  const take = (name) => { const values = []; for (let at = args.indexOf(name); at >= 0; at = args.indexOf(name)) { const value = args[at + 1]; if (value === undefined || value.startsWith('--')) { console.error(`${name} needs a value.`); return null; } values.push(value); args.splice(at, 2); } return values; };
  const flag = (name) => { const at = args.indexOf(name); if (at < 0) return false; args.splice(at, 1); return true; };
  const configs = take('--config');
  const expect = take('--expect-author');
  const extraFiles = take('--text-file');
  if (!configs || !expect || !extraFiles) return 2;
  const json = flag('--json');
  const strict = flag('--strict');
  const history = !flag('--no-history');
  if (!args.length || args[0].startsWith('--') || args.length > 1) { console.error('Usage: node scan.mjs <repo folder> [--config file]... [--expect-author "Name <email>"] [--text-file file]... [--no-history] [--strict] [--json]'); return 2; }
  const root = path.resolve(args[0]);
  if (!fs.existsSync(root)) { console.error(`${root} was not found.`); return 2; }
  let config;
  try { config = loadConfig([path.join(root, '.butler-scan.json'), process.env.GITHUB_BUTLER_SCAN_CONFIG, ...configs]); } catch (error) { console.error(error.message); return 2; }
  if (expect.length) config.expectAuthor = expect[expect.length - 1];
  const result = scanRepo(root, config, { history });
  for (const extra of extraFiles) {
    if (!fs.existsSync(extra)) { console.error(`${extra} was not found.`); return 2; }
    const text = decodeText(fs.readFileSync(extra));
    if (text !== null) result.findings.push(...scanText(`text ${path.basename(extra)}`, text, config, { markers: false }));
  }
  const errors = result.findings.filter((item) => item.severity === 'error');
  const warnings = result.findings.filter((item) => item.severity === 'warn');
  if (json) console.log(JSON.stringify({ ok: !errors.length && !(strict && warnings.length), ...result }));
  else {
    for (const item of [...errors, ...warnings]) console.log(`${item.severity === 'error' ? 'ERROR' : 'warn '} ${item.rule.padEnd(12)} ${item.file}${item.line ? ':' + item.line : ''}  ${item.message}: ${item.match}`);
    console.log(`Scanned ${result.files} file${result.files === 1 ? '' : 's'}${result.git ? (history ? ' and the commit history' : ' (history not checked)') : ' (not a git repository: every file in the folder)'}: ${errors.length} error${errors.length === 1 ? '' : 's'}, ${warnings.length} warning${warnings.length === 1 ? '' : 's'}.`);
    if (!configs.length && !process.env.GITHUB_BUTLER_SCAN_CONFIG) console.log('No private patterns were given (--config). Add the owner\'s name, email, home folder and machine name in a file outside the repository to catch them too.');
  }
  return errors.length || (strict && warnings.length) ? 1 : 0;
}

const direct = process.argv[1] && (() => { try { return pathToFileURL(fs.realpathSync(process.argv[1])).href.toLowerCase() === import.meta.url.toLowerCase(); } catch { return false; } })();
if (direct) process.exit(main());
