// Run with: npm test. Offline: the publish tests run with gh signed out (an empty gh config folder and no
// tokens), so preflight's read-only gh calls fail locally and nothing reaches GitHub.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { makeRepo, tempDir, write, git, has, node, root, scripts, signedOut } from './helpers.mjs';
import { crlfFiles, defaultCommands, findBash } from '../skills/github-butler/scripts/rehearse.mjs';

const pwsh = has('pwsh') ? 'pwsh' : '';
// Git Bash on Windows (WSL's bash.exe on PATH cannot read Windows paths), plain bash elsewhere.
const bash = findBash();

test('rehearse: CRLF detection and default commands', () => {
  const listing = 'i/lf    w/lf    attr/text eol=lf      \ta.md\ni/crlf  w/crlf  attr/                 \tb.txt\ni/-text w/-text attr/-text             \tc.png';
  assert.deepEqual(crlfFiles(listing), ['b.txt']);
  const dir = tempDir('pkg');
  assert.deepEqual(defaultCommands(dir), []);
  write(dir, 'package.json', JSON.stringify({ scripts: { test: 'node --test' } }));
  assert.deepEqual(defaultCommands(dir), ['npm test']);
});

test('rehearse: passes a clean repo, fails when a command leaves files behind', () => {
  const clean = makeRepo({ 'README.md': '# x\n', '.gitignore': 'out/\n' });
  const ok = node('rehearse.mjs', [clean, '--run', 'node -e "require(\'fs\').mkdirSync(\'out\')"', '--json']);
  assert.equal(ok.status, 0, ok.stdout + ok.stderr);
  const bad = node('rehearse.mjs', [clean, '--run', 'node -e "require(\'fs\').writeFileSync(\'stray.txt\', \'x\')"', '--json']);
  assert.equal(bad.status, 1);
  assert.ok(JSON.parse(bad.stdout).checks.some((check) => !check.ok && /untracked/.test(check.name)));
  const failing = node('rehearse.mjs', [clean, '--run', 'node -e "process.exit(3)"', '--json']);
  assert.equal(failing.status, 1);
  assert.equal(node('rehearse.mjs', [tempDir('nogit')]).status, 2);
  const shown = node('rehearse.mjs', [clean, '--run', 'node -e "console.log(4242)"', '--show-output']);
  assert.match(shown.stdout, /\| 4242/);
  for (const script of ['scan.mjs', 'links.mjs', 'rehearse.mjs', 'fresh-repo.mjs']) { const help = node(script, ['--help']); assert.equal(help.status, 0, script); assert.match(help.stdout, /github-butler/); }
});

test('fresh-repo: copies only what would be published, sets the identity, never overwrites', () => {
  const source = makeRepo({ 'README.md': '# x\n', '.gitignore': 'secret.txt\n', 'secret.txt': 'private', 'src/a.js': 'a' });
  const target = path.join(tempDir('fresh'), 'new');
  const run = node('fresh-repo.mjs', [source, target, '--name', 'owner', '--email', 'owner@users.noreply.github.com']);
  assert.equal(run.status, 0, run.stderr);
  assert.ok(fs.existsSync(path.join(target, 'src', 'a.js')));
  assert.ok(!fs.existsSync(path.join(target, 'secret.txt')), 'ignored files stay behind');
  assert.equal(git(target, 'config', 'user.email').stdout.trim(), 'owner@users.noreply.github.com');
  assert.equal(git(target, 'config', 'core.autocrlf').stdout.trim(), 'false');
  assert.equal(git(target, 'branch', '--show-current').stdout.trim(), 'main');
  assert.notEqual(git(target, 'rev-parse', 'HEAD').status, 0, 'nothing is committed for the owner');
  assert.equal(node('fresh-repo.mjs', [source, target, '--name', 'o', '--email', 'o@x']).status, 1, 'an existing folder is refused');
  assert.ok(fs.existsSync(path.join(source, 'secret.txt')), 'the source is untouched');
});

function publishConfig(repo, extra = {}) {
  const dir = tempDir('pubcfg');
  return write(dir, 'publish.json', JSON.stringify({ repo, slug: 'octo/demo', tag: 'v1.0.0', identity: { name: 'tester', email: 'tester@users.noreply.github.com' }, expectCommits: 1, ...extra }));
}

test('publish.ps1: parses, refuses GitHub stages without approval, preflight stops on a dirty tree', { skip: pwsh ? false : 'pwsh (PowerShell 7) is not installed' }, () => {
  const parsed = spawnSync(pwsh, ['-NoProfile', '-Command', `$e=$null; [void][System.Management.Automation.Language.Parser]::ParseFile('${path.join(scripts, 'publish.ps1')}',[ref]$null,[ref]$e); if ($e) { $e | % { $_.Message }; exit 1 }`], { encoding: 'utf8' });
  assert.equal(parsed.status, 0, parsed.stdout);
  const repo = makeRepo({ 'README.md': '# x\n' });
  const cfg = publishConfig(repo);
  for (const stage of ['private', 'public', 'release', 'repush', 'all']) {
    const run = spawnSync(pwsh, ['-NoProfile', '-File', path.join(scripts, 'publish.ps1'), '-Config', cfg, '-Stage', stage], { encoding: 'utf8', env: signedOut() });
    assert.notEqual(run.status, 0, stage);
    assert.match(run.stdout + run.stderr, /approved publishing octo\/demo in chat/, stage);
  }
  const wrong = spawnSync(pwsh, ['-NoProfile', '-File', path.join(scripts, 'publish.ps1'), '-Config', cfg, '-Stage', 'private', '-Approve', 'octo/other'], { encoding: 'utf8', env: signedOut() });
  assert.match(wrong.stdout + wrong.stderr, /approved publishing octo\/demo/, 'approval for another repo does not count');
  write(repo, 'new.txt', 'uncommitted');
  const dirty = spawnSync(pwsh, ['-NoProfile', '-File', path.join(scripts, 'publish.ps1'), '-Config', cfg, '-Stage', 'preflight'], { encoding: 'utf8', env: signedOut() });
  assert.notEqual(dirty.status, 0);
  const said = dirty.stdout + dirty.stderr;
  assert.match(said, /working tree is not clean/);
  assert.match(said, /tag v1\.0\.0 is missing/, 'preflight goes on and lists every failure');
  assert.match(said, /PREFLIGHT FAILED \(\d+\)/);
  assert.match(said, /gh is not signed in/, 'the test ran signed out, so no GitHub call was made');
  assert.ok(!/at line:|ScriptStackTrace|\.ps1:\d+/.test(said), 'no PowerShell exception trace');
});

test('publish.sh: parses, refuses GitHub stages without approval, preflight stops on a missing tag', { skip: bash ? false : 'bash is not installed' }, () => {
  assert.equal(spawnSync(bash, ['-n', path.join(scripts, 'publish.sh')]).status, 0);
  const repo = makeRepo({ 'README.md': '# x\n' });
  const cfg = publishConfig(repo);
  const sh = (args) => spawnSync(bash, [path.join(scripts, 'publish.sh').replace(/\\/g, '/'), ...args], { encoding: 'utf8', env: signedOut() });
  for (const stage of ['private', 'public', 'release', 'repush', 'all']) {
    const run = sh(['--config', cfg, '--stage', stage]);
    assert.notEqual(run.status, 0, stage);
    assert.match(run.stdout + run.stderr, /approved publishing octo\/demo in chat/, stage);
  }
  write(repo, 'new.txt', 'uncommitted');
  const pre = sh(['--config', cfg, '--stage', 'preflight']);
  assert.notEqual(pre.status, 0);
  assert.match(pre.stdout + pre.stderr, /tag v1\.0\.0 is missing/);
  assert.match(pre.stdout + pre.stderr, /working tree is not clean/, 'preflight goes on and lists every failure');
  assert.match(pre.stdout + pre.stderr, /gh is not signed in/, 'the test ran signed out, so no GitHub call was made');
  assert.equal(sh(['--config', cfg, '--stage', 'nonsense']).status, 2);
});

test('install.sh: installs, refuses unknown targets and relative folders', { skip: bash ? false : 'bash is not installed' }, () => {
  const home = tempDir('home');
  const env = { ...process.env, HOME: home };
  const script = path.join(root, 'install.sh').replace(/\\/g, '/');
  const run = spawnSync(bash, [script], { encoding: 'utf8', env });
  assert.equal(run.status, 0, run.stderr);
  assert.match(run.stdout, /Created by Brett Yandell/);
  const installed = spawnSync(bash, ['-c', 'test -f "$HOME/.claude/skills/github-butler/SKILL.md" && test -f "$HOME/.claude/skills/github-butler/scripts/preview.mjs"'], { env });
  assert.equal(installed.status, 0, 'the skill is in ~/.claude/skills/github-butler');
  assert.equal(spawnSync(bash, [script, 'copliot'], { encoding: 'utf8', env }).status, 2, 'a misspelt target is refused, not used as a folder');
  assert.equal(spawnSync(bash, [script, '~/skills'], { encoding: 'utf8', env }).status, 2, 'a quoted ~ path is refused');
  assert.equal(spawnSync(bash, [script, '--bogus'], { encoding: 'utf8', env }).status, 2);
  assert.match(spawnSync(bash, [script, '--help'], { encoding: 'utf8', env }).stdout, /Installs the github-butler skill/);
});

test('install.ps1: installs to a destination, refuses unknown options and relative folders', { skip: pwsh ? false : 'pwsh (PowerShell 7) is not installed' }, () => {
  const dest = path.join(tempDir('skills'), 'skills');
  const script = path.join(root, 'install.ps1');
  const run = spawnSync(pwsh, ['-NoProfile', '-File', script, '-Destination', dest], { encoding: 'utf8' });
  assert.equal(run.status, 0, run.stderr + run.stdout);
  assert.ok(fs.existsSync(path.join(dest, 'github-butler', 'SKILL.md')));
  assert.match(run.stdout, /Created by Brett Yandell/);
  assert.notEqual(spawnSync(pwsh, ['-NoProfile', '-File', script, '-Bogus'], { encoding: 'utf8' }).status, 0, 'unknown options are refused');
  assert.notEqual(spawnSync(pwsh, ['-NoProfile', '-File', script, '-Destination', 'relative\\skills'], { encoding: 'utf8' }).status, 0);
  assert.notEqual(spawnSync(pwsh, ['-NoProfile', '-File', script, '-Target', 'copliot'], { encoding: 'utf8' }).status, 0);
});

test('this repository passes its own scan and link check', () => {
  const scan = node('scan.mjs', [root, '--no-history']);
  assert.equal(scan.status, 0, scan.stdout);
  const links = node('links.mjs', [root]);
  assert.equal(links.status, 0, links.stdout);
});

test('SKILL.md: frontmatter the agent loaders accept, and every script it names exists', () => {
  const text = fs.readFileSync(path.join(root, 'skills', 'github-butler', 'SKILL.md'), 'utf8');
  const front = /^---\n([\s\S]*?)\n---\n/.exec(text.replace(/\r\n/g, '\n'));
  assert.ok(front, 'frontmatter at the top');
  assert.match(front[1], /^name: github-butler$/m);
  const description = /^description: (.+)$/m.exec(front[1]);
  assert.ok(description && description[1].length <= 1024, 'description present and at most 1024 characters');
  assert.ok(!/[<>]/.test(description[1]), 'no angle brackets in the description');
  for (const found of text.matchAll(/scripts\/([\w.-]+\.(mjs|ps1|sh))/g)) assert.ok(fs.existsSync(path.join(scripts, found[1])), found[1]);
  for (const found of text.matchAll(/references\/([\w.-]+\.md)/g)) assert.ok(fs.existsSync(path.join(root, 'skills', 'github-butler', 'references', found[1])), found[1]);
  assert.ok(text.split('\n').length < 500, 'SKILL.md stays short');
});

test('publish: never pushes when origin is another repository, refuses option-like tags and junk counts', { skip: bash ? false : 'bash is not installed' }, () => {
  const repo = makeRepo({ 'README.md': '# x\n' });
  git(repo, 'tag', '-a', 'v1.0.0', '-m', 'v1');
  const bare = path.join(tempDir('bare'), 'upstream.git');
  spawnSync('git', ['init', '-q', '--bare', bare]);
  git(repo, 'remote', 'add', 'origin', bare);
  const cfg = publishConfig(repo);
  const sh = (file, stage) => spawnSync(bash, [path.join(scripts, 'publish.sh').replace(/\\/g, '/'), '--config', file, '--stage', stage, '--approve', 'octo/demo'], { encoding: 'utf8', env: signedOut() });
  for (const stage of ['private', 'release', 'repush', 'public']) {
    const run = sh(cfg, stage);
    assert.notEqual(run.status, 0, stage);
    assert.match(run.stdout + run.stderr, /origin pushes to .*not github\.com\/octo\/demo/, stage);
  }
  const mirror = sh(publishConfig(repo, { tag: '--mirror' }), 'release');
  assert.match(mirror.stdout + mirror.stderr, /cannot start with '-'/);
  const junk = sh(publishConfig(repo, { expectCommits: '1; echo INJ' }), 'preflight');
  assert.match(junk.stdout + junk.stderr, /expectCommits must be a whole number/);
  assert.ok(!/INJ/.test(junk.stdout), 'nothing from the config was run');
  if (pwsh) {
    const ps = spawnSync(pwsh, ['-NoProfile', '-File', path.join(scripts, 'publish.ps1'), '-Config', cfg, '-Stage', 'release', '-Approve', 'octo/demo'], { encoding: 'utf8', env: signedOut() });
    assert.match(ps.stdout + ps.stderr, /origin pushes to .*not github\.com\/octo\/demo/);
    const psMirror = spawnSync(pwsh, ['-NoProfile', '-File', path.join(scripts, 'publish.ps1'), '-Config', publishConfig(repo, { tag: '--mirror' }), '-Stage', 'release', '-Approve', 'octo/demo'], { encoding: 'utf8', env: signedOut() });
    assert.match(psMirror.stdout + psMirror.stderr, /cannot start with '-'/);
  }
  assert.equal(spawnSync('git', ['--git-dir', bare, 'show-ref'], { encoding: 'utf8' }).stdout.trim(), '', 'the unrelated remote received nothing');
});

test('publish: a separate push URL or a push rewrite cannot send the push elsewhere', { skip: bash ? false : 'bash is not installed' }, () => {
  const repo = makeRepo({ 'README.md': '# x\n' });
  git(repo, 'tag', '-a', 'v1.0.0', '-m', 'v1');
  const bare = path.join(tempDir('bare2'), 'elsewhere.git');
  spawnSync('git', ['init', '-q', '--bare', bare]);
  git(repo, 'remote', 'add', 'origin', 'https://github.com/octo/demo.git');
  git(repo, 'remote', 'set-url', '--push', 'origin', bare);
  const cfg = publishConfig(repo);
  const sh = () => spawnSync(bash, [path.join(scripts, 'publish.sh').replace(/\\/g, '/'), '--config', cfg, '--stage', 'release', '--approve', 'octo/demo'], { encoding: 'utf8', env: signedOut() });
  assert.match(sh().stderr, /origin pushes to .*not github\.com\/octo\/demo/);
  if (pwsh) {
    const ps = spawnSync(pwsh, ['-NoProfile', '-File', path.join(scripts, 'publish.ps1'), '-Config', cfg, '-Stage', 'release', '-Approve', 'octo/demo'], { encoding: 'utf8', env: signedOut() });
    assert.match(ps.stdout + ps.stderr, /origin pushes to .*not github\.com\/octo\/demo/);
  }
  git(repo, 'remote', 'set-url', '--delete', '--push', 'origin', bare.replace(/\\/g, '\\\\'));
  git(repo, 'config', `url.${bare}.pushInsteadOf`, 'https://github.com/octo/demo.git');
  assert.match(sh().stderr, /insteadOf or pushInsteadOf rewrites|origin pushes to .*not github\.com\/octo\/demo/, 'a push rewrite is refused');
  assert.equal(spawnSync('git', ['--git-dir', bare, 'show-ref'], { encoding: 'utf8' }).stdout.trim(), '', 'nothing reached the other repository');
});
