#!/usr/bin/env node
// github-butler release-prep: the local part of a release in one command. It renders the images, commits,
// re-renders the images that show the commit (and folds them into the same commit), tags, runs the
// post-commit commands (for example the installer), then runs the checks side by side: strict scan, link
// check, fresh-clone rehearsal, folder comparisons and, for a first release, publish preflight.
//
//   node release-prep.mjs <release-prep.json> [--dry-run]
//
// Nothing is pushed and nothing changes on GitHub, except that preview images send Markdown to
// api.github.com for rendering and preflight makes read-only gh calls. It refuses to amend a commit or move
// a tag that is already on a remote. --dry-run prints the plan without changing anything.
//
// Config (JSON; relative paths are resolved from the config file's folder unless noted):
//   { "repo": "C:/Projects/my-tool",
//     "message": "commit-message.txt",          commit message file (required)
//     "amend": false,                            fold into the current HEAD instead of a new commit (never if pushed)
//     "tag": "v1.1.0", "tagMessage": "my-tool 1.1.0",
//     "images": [ { "args": [".", "--widths", "desktop", "--crop", "1010", "--slug", "owner/name", ...],
//                   "copy": { "README-repo-desktop.png": "docs/images/repo-desktop.png" } } ],
//                                                preview.mjs runs (args as on its command line, run in the repo);
//                                                copy: output file -> repo path
//     "slides": [ { "spec": "docs/social/post.json", "out": "C:/somewhere/linkedin" } ],   spec relative to the repo
//     "scanConfig": "private-scan.json", "expectAuthor": "login <login@users.noreply.github.com>",
//     "checks": ["npm test"],                    commands for the fresh-clone rehearsal
//     "after": ["powershell -ExecutionPolicy Bypass -File install.ps1"],   run in the repo after the commit
//     "same": [["skills/my-tool", "~/.claude/skills/my-tool"]],            folders that must be identical
//     "publishConfig": "publish.json" }          first release only: also run publish preflight
// Exit code: 0 when every step passed, 1 when one failed, 2 for bad usage.
import { spawn, spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));

export function loadPlan(file) {
  const base = path.dirname(path.resolve(file));
  const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
  const from = (p) => (p ? path.resolve(base, p.replace(/^~(?=[\\/])/, os.homedir())) : '');
  const repo = from(raw.repo || '.');
  const inRepo = (p) => path.resolve(repo, p.replace(/^~(?=[\\/])/, os.homedir()));
  if (!raw.message) throw new Error('The config needs "message", the commit message file.');
  const plan = {
    repo, message: from(raw.message), amend: Boolean(raw.amend), tag: raw.tag || '', tagMessage: raw.tagMessage || raw.tag || '',
    images: (raw.images || []).map((item) => ({ args: item.args || [], copy: item.copy || {} })),
    slides: (raw.slides || []).map((item) => ({ spec: inRepo(item.spec), out: from(item.out) })),
    scanConfig: from(raw.scanConfig), expectAuthor: raw.expectAuthor || '', checks: raw.checks || [], after: raw.after || [],
    same: (raw.same || []).map(([a, b]) => [inRepo(a), inRepo(b)]), publishConfig: from(raw.publishConfig),
  };
  if (!fs.existsSync(path.join(repo, '.git'))) throw new Error(`${repo} is not a git repository.`);
  if (!fs.existsSync(plan.message)) throw new Error(`The commit message file ${plan.message} was not found.`);
  if (plan.tag && (plan.tag.startsWith('-') || spawnSync('git', ['check-ref-format', `refs/tags/${plan.tag}`]).status !== 0)) throw new Error(`"${plan.tag}" is not a valid tag name.`);
  return plan;
}

const git = (repo, ...args) => spawnSync('git', ['-c', 'safe.directory=*', '-C', repo, ...args], { encoding: 'utf8', maxBuffer: 1 << 28 });
// True when HEAD is on any remote-tracking branch, i.e. it has been pushed somewhere.
export const headPushed = (repo) => Boolean(git(repo, 'branch', '-r', '--contains', 'HEAD').stdout.trim());
export const tagOnRemote = (repo, tag) => {
  const remotes = git(repo, 'remote').stdout.split('\n').filter(Boolean);
  return remotes.some((remote) => git(repo, 'ls-remote', '--tags', remote, `refs/tags/${tag}`).stdout.trim());
};

// Folder digest: relative path + sha256 of every file. Equal digests mean identical folders.
export function folderDigest(dir) {
  const hash = crypto.createHash('sha256');
  const walk = (rel) => {
    for (const entry of fs.readdirSync(path.join(dir, rel), { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1))) {
      const next = rel ? `${rel}/${entry.name}` : entry.name;
      if (entry.isDirectory()) walk(next);
      else { hash.update(next + '\0'); hash.update(fs.readFileSync(path.join(dir, next))); }
    }
  };
  walk('');
  return hash.digest('hex');
}

const run = (command, args, options = {}) => new Promise((resolve) => {
  const child = spawn(command, args, { shell: !args.length, ...options });
  let out = '';
  child.stdout?.on('data', (chunk) => { out += chunk; });
  child.stderr?.on('data', (chunk) => { out += chunk; });
  child.on('error', (error) => resolve({ code: 1, out: String(error.message) }));
  child.on('close', (code) => resolve({ code: code ?? 1, out }));
});
const node = (script, args, cwd) => run(process.execPath, [path.join(here, script), ...args], { cwd });
const tail = (text, lines = 12) => text.trim().split('\n').slice(-lines).map((line) => `     | ${line}`).join('\n');

export async function main(argv = process.argv.slice(2)) {
  if (!argv.length || argv.includes('--help') || argv.includes('-h')) {
    console.log(fs.readFileSync(new URL(import.meta.url), 'utf8').split('\n').slice(1).join('\n').split(/\n(?!\/\/)/)[0].split('\n').map((line) => line.replace(/^\/\/ ?/, '')).join('\n'));
    return argv.length ? 0 : 2;
  }
  const dry = argv.includes('--dry-run');
  const rest = argv.filter((arg) => arg !== '--dry-run');
  if (rest.length !== 1 || rest[0].startsWith('--')) { console.error('Usage: node release-prep.mjs <release-prep.json> [--dry-run]'); return 2; }
  let plan;
  try { plan = loadPlan(rest[0]); } catch (error) { console.error(error.message); return 2; }
  const { repo } = plan;
  const results = [];
  const step = (name, ok = true, detail = '') => { results.push({ name, ok }); console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${detail ? '\n' + detail : ''}`); return ok; };
  const finish = () => {
    const failed = results.filter((item) => !item.ok);
    console.log(failed.length ? `\nRelease prep FAILED (${failed.length}): ${failed.map((item) => item.name).join('; ')}` : `\nRelease prep passed: ${git(repo, 'log', '-1', '--format=%h %s').stdout.trim()}${plan.tag ? `, tag ${plan.tag}` : ''}. Nothing was pushed.`);
    return failed.length ? 1 : 0;
  };

  // Guards before anything changes.
  if (plan.amend && headPushed(repo)) { console.error('HEAD is already on a remote; a published commit is never amended. Set "amend": false for a new commit.'); return 2; }
  if (plan.tag && tagOnRemote(repo, plan.tag)) { console.error(`Tag ${plan.tag} already exists on a remote; a published tag is never moved. Use a new version.`); return 2; }
  if (dry) {
    console.log(`Plan for ${repo}:`);
    console.log(`  ${plan.images.length} preview run(s), ${plan.slides.length} slide set(s); ${plan.amend ? 'amend HEAD' : 'new commit'} from ${plan.message}${plan.tag ? `; tag ${plan.tag}` : ''}`);
    console.log(`  after: ${plan.after.join(' | ') || '-'}; checks: scan --strict, links, rehearse (${plan.checks.join(', ') || 'npm test if present'})${plan.same.length ? ', folder comparisons' : ''}${plan.publishConfig ? ', publish preflight' : ''}`);
    return 0;
  }

  const renderImages = async () => {
    for (const job of plan.images) {
      const out = fs.mkdtempSync(path.join(os.tmpdir(), 'github-butler-release-img-'));
      const result = await node('preview.mjs', [...job.args, '--out', out], repo);
      if (result.code !== 0) return step(`preview ${job.args.join(' ')}`, false, tail(result.out));
      for (const [from, to] of Object.entries(job.copy)) fs.copyFileSync(path.join(out, from), path.join(repo, to));
      fs.rmSync(out, { recursive: true, force: true });
    }
    for (const set of plan.slides) {
      const result = await node('social.mjs', ['slides', set.spec, '--out', set.out], repo);
      if (result.code !== 0) return step(`slides ${set.spec}`, false, tail(result.out));
    }
    return true;
  };
  const commit = (amend) => {
    git(repo, 'add', '-A');
    const args = ['commit', '-q', ...(amend ? ['--amend'] : []), '-F', plan.message];
    const made = git(repo, ...args);
    return made.status === 0 || /nothing to commit/.test(made.stdout + made.stderr) ? true : step('commit', false, tail(made.stdout + made.stderr));
  };

  // 1. Images, 2. commit, 3. images again (they can show the commit message), folded into the same commit.
  if (plan.images.length || plan.slides.length) { if (!(await renderImages())) return finish(); step('images rendered'); }
  if (!commit(plan.amend)) return finish();
  step(`${plan.amend ? 'amended' : 'committed'} ${git(repo, 'log', '-1', '--format=%h %s').stdout.trim()}`);
  if (plan.images.length) {
    if (!(await renderImages())) return finish();
    if (git(repo, 'status', '--porcelain').stdout.trim()) {
      if (headPushed(repo)) { step('fold re-rendered images into the commit', false, '     | HEAD is on a remote now; not amending.'); return finish(); }
      if (!commit(true)) return finish();
      step('re-rendered images folded into the same commit');
    } else step('re-rendered images unchanged');
  }
  // 4. Tag (moved only while it exists nowhere but here).
  if (plan.tag) {
    const tagged = git(repo, 'tag', '-f', '-a', plan.tag, '-m', plan.tagMessage);
    if (!step(`tag ${plan.tag} on ${git(repo, 'rev-parse', '--short', 'HEAD').stdout.trim()}`, tagged.status === 0, tagged.status === 0 ? '' : tail(tagged.stderr))) return finish();
  }
  // 5. Post-commit commands, in order.
  for (const command of plan.after) {
    const result = await run(command, [], { cwd: repo });
    if (!step(`after: ${command}`, result.code === 0, result.code === 0 ? '' : tail(result.out))) return finish();
  }
  // 6. Checks, side by side.
  const scanArgs = [repo, '--strict', ...(plan.scanConfig ? ['--config', plan.scanConfig] : []), ...(plan.expectAuthor ? ['--expect-author', plan.expectAuthor] : [])];
  const pwsh = spawnSync('pwsh', ['-NoProfile', '-Command', 'exit 0']).status === 0;
  const checks = [
    ['scan --strict', node('scan.mjs', scanArgs, repo)],
    ['links', node('links.mjs', [repo], repo)],
    ['fresh-clone rehearsal', node('rehearse.mjs', [repo, ...plan.checks.flatMap((command) => ['--run', command])], repo)],
  ];
  if (plan.publishConfig) {
    checks.push(['publish preflight', pwsh
      ? run('pwsh', ['-NoProfile', '-File', path.join(here, 'publish.ps1'), '-Config', plan.publishConfig, '-Stage', 'preflight'], { cwd: repo })
      : run('bash', [path.join(here, 'publish.sh'), '--config', plan.publishConfig, '--stage', 'preflight'], { cwd: repo })]);
  }
  const done = await Promise.all(checks.map(async ([name, promise]) => [name, await promise]));
  for (const [name, result] of done) step(name, result.code === 0, result.code === 0 ? '' : tail(result.out));
  for (const [a, b] of plan.same) {
    const same = fs.existsSync(a) && fs.existsSync(b) && folderDigest(a) === folderDigest(b);
    step(`same: ${path.relative(repo, a) || a} = ${b}`, same, same ? '' : '     | the folders differ (or one is missing); reinstall or check the "after" commands');
  }
  return finish();
}

const direct = process.argv[1] && (() => { try { return pathToFileURL(fs.realpathSync(process.argv[1])).href.toLowerCase() === import.meta.url.toLowerCase(); } catch { return false; } })();
if (direct) process.exit(await main());
