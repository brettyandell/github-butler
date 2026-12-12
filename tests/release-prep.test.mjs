// Run with: npm test. Offline: no images (they need GitHub and a browser), local bare remotes only.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { makeRepo, tempDir, write, git, node } from './helpers.mjs';
import { loadPlan, headPushed, tagOnRemote, folderDigest } from '../skills/github-butler/scripts/release-prep.mjs';

function setup(extra = {}) {
  const repo = makeRepo({ 'README.md': '# demo\n', 'pkg/a.txt': 'a\n' }, { name: 'tester', email: 'tester@users.noreply.github.com' });
  const dir = tempDir('rp');
  write(dir, 'msg.txt', 'demo 1.1.0\n');
  const install = path.join(tempDir('installed'), 'pkg');
  const cfg = write(dir, 'release-prep.json', JSON.stringify({
    repo, message: 'msg.txt', tag: 'v1.1.0', tagMessage: 'demo 1.1.0', expectAuthor: 'tester <tester@users.noreply.github.com>',
    checks: ['node -e "process.exit(0)"'],
    after: [`node -e "require('fs').cpSync('pkg', process.argv[1], { recursive: true })" "${install.replace(/\\/g, '/')}"`],
    same: [['pkg', install]], ...extra,
  }));
  return { repo, cfg, install };
}

test('release-prep: commits, tags, runs the after commands and every check', () => {
  const { repo, cfg } = setup();
  write(repo, 'CHANGELOG.md', '## 1.1.0\n');
  const run = node('release-prep.mjs', [cfg], { timeout: 180000 });
  assert.equal(run.status, 0, run.stdout + run.stderr);
  assert.match(run.stdout, /ok   committed .*demo 1\.1\.0/);
  assert.match(run.stdout, /ok   tag v1\.1\.0/);
  assert.match(run.stdout, /ok   scan --strict/);
  assert.match(run.stdout, /ok   fresh-clone rehearsal/);
  assert.match(run.stdout, /ok   same: pkg = /);
  assert.match(run.stdout, /Nothing was pushed/);
  assert.equal(git(repo, 'rev-list', '--count', 'HEAD').stdout.trim(), '2', 'a new commit, not an amend');
  assert.equal(git(repo, 'rev-parse', 'v1.1.0^{commit}').stdout.trim(), git(repo, 'rev-parse', 'HEAD').stdout.trim());
  assert.equal(git(repo, 'status', '--porcelain').stdout.trim(), '');
});

test('release-prep: never amends a pushed commit or moves a published tag', () => {
  const { repo, cfg } = setup({ amend: true });
  const bare = path.join(tempDir('remote'), 'r.git');
  spawnSync('git', ['init', '-q', '--bare', bare]);
  git(repo, 'remote', 'add', 'origin', bare);
  git(repo, 'push', '-q', 'origin', 'main');
  git(repo, 'fetch', '-q', 'origin');
  assert.ok(headPushed(repo));
  const amend = node('release-prep.mjs', [cfg]);
  assert.equal(amend.status, 2);
  assert.match(amend.stderr, /never amended/);
  const { cfg: cfg2, repo: repo2 } = setup();
  git(repo2, 'remote', 'add', 'origin', bare);
  git(repo2, 'tag', '-a', 'v1.1.0', '-m', 'x');
  git(repo2, 'push', '-q', 'origin', 'refs/tags/v1.1.0');
  assert.ok(tagOnRemote(repo2, 'v1.1.0'));
  const tag = node('release-prep.mjs', [cfg2]);
  assert.equal(tag.status, 2);
  assert.match(tag.stderr, /never moved/);
});

test('release-prep: a failing check fails the run; dry run changes nothing; bad configs are refused', () => {
  const { repo, cfg } = setup({ checks: ['node -e "process.exit(3)"'] });
  write(repo, 'x.txt', 'x\n');
  const failed = node('release-prep.mjs', [cfg], { timeout: 180000 });
  assert.equal(failed.status, 1);
  assert.match(failed.stdout, /FAIL fresh-clone rehearsal/);
  const fresh = setup();
  write(fresh.repo, 'y.txt', 'y\n');
  const dry = node('release-prep.mjs', [fresh.cfg, '--dry-run']);
  assert.equal(dry.status, 0);
  assert.match(dry.stdout, /new commit/);
  assert.equal(git(fresh.repo, 'rev-list', '--count', 'HEAD').stdout.trim(), '1');
  const dir = tempDir('badcfg');
  assert.throws(() => loadPlan(write(dir, 'a.json', JSON.stringify({ repo: fresh.repo }))), /message/);
  write(dir, 'm.txt', 'm');
  assert.throws(() => loadPlan(write(dir, 'b.json', JSON.stringify({ repo: fresh.repo, message: 'm.txt', tag: '--mirror' }))), /not a valid tag/);
  assert.equal(node('release-prep.mjs', []).status, 2);
});

test('release-prep: folder digests compare content and names', () => {
  const a = tempDir('da');
  const b = tempDir('db');
  write(a, 'x/1.txt', 'one');
  write(b, 'x/1.txt', 'one');
  assert.equal(folderDigest(a), folderDigest(b));
  fs.writeFileSync(path.join(b, 'x', '1.txt'), 'two');
  assert.notEqual(folderDigest(a), folderDigest(b));
});
