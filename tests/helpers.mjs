// Shared helpers for the tests. Every test works in its own folder under the system temp folder.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

export const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const scripts = path.join(root, 'skills', 'github-butler', 'scripts');
// Every temp folder a test makes is removed when the test process exits.
const made = [];
process.on('exit', () => { for (const dir of made) { try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* a browser may still hold a file */ } } });
export const tempDir = (label = 'test') => { const dir = fs.mkdtempSync(path.join(os.tmpdir(), `github-butler-${label}-`)); made.push(dir); return dir; };
export const write = (dir, rel, text) => { const file = path.join(dir, rel); fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); return file; };
export const git = (dir, ...args) => spawnSync('git', ['-C', dir, ...args], { encoding: 'utf8' });
export const has = (command, args = ['--version']) => spawnSync(command, args, { encoding: 'utf8' }).status === 0;
export const node = (script, args, options = {}) => spawnSync(process.execPath, [path.join(scripts, script), ...args], { encoding: 'utf8', ...options });

// A git repository with a local identity and the given files, committed when commit is true.
export function makeRepo(files, { commit = true, name = 'tester', email = 'tester@users.noreply.github.com', message = 'First commit' } = {}) {
  const dir = tempDir('repo');
  git(dir, 'init', '-q', '-b', 'main');
  git(dir, 'config', 'user.name', name);
  git(dir, 'config', 'user.email', email);
  git(dir, 'config', 'core.autocrlf', 'false');
  for (const [rel, text] of Object.entries(files)) write(dir, rel, text);
  if (commit) {
    git(dir, 'add', '-A');
    const msg = write(tempDir('msg'), 'message.txt', message);
    git(dir, 'commit', '-q', '-F', msg);
  }
  return dir;
}

// An environment in which gh is signed out (an empty config folder, no tokens), so tests never reach GitHub.
export const signedOut = () => ({ ...process.env, GH_CONFIG_DIR: tempDir('gh'), GH_TOKEN: '', GITHUB_TOKEN: '', GH_ENTERPRISE_TOKEN: '', GITHUB_ENTERPRISE_TOKEN: '' });

// Words the scanner looks for, put together at run time so this file does not contain them.
export const planted = {
  trailer: ['Co', 'Authored', 'By:'].join('-') + ' Helper Bot <bot@example.com>',
  token: 'gh' + 'p_' + 'A'.repeat(36),
  windowsHome: ['C:', 'Users', 'Jane'].join('\\') + '\\project',
  unixHome: '/' + 'home' + '/jane/project',
  gitBashHome: ['', 'c', 'Users', 'jane', 'x'].join('/'),
  personalEmail: 'jane.doe' + '@' + 'mailbox.test',
};
