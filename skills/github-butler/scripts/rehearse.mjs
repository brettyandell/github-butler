#!/usr/bin/env node
// github-butler rehearse: clones the committed repository the way a CI runner sees it (a fresh clone,
// LF line endings, no local leftovers), runs the CI commands in it, and checks that nothing changed.
//
//   node rehearse.mjs <repo folder> [--run "command"]... [--show-output] [--keep] [--json]
//
// Commands: each --run, in order. Without --run: "npm test" when package.json has a test script.
// After the commands: the clone must have no changes (git diff and git status are empty), shell scripts
// must be executable in git, and text files should not be stored with CRLF line endings.
// Only what is committed is rehearsed; uncommitted changes in the folder are reported and left out.
// A passing command is judged by its exit code only; --show-output prints what each command printed, so
// you can check the output itself (the docs truth pass still needs a person or agent to compare it).
// Nothing is sent anywhere. The clone goes in the system temp folder and is removed unless --keep.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

// safe.directory: a repository on /mnt/c seen from WSL belongs to another user, and git refuses it otherwise.
const git = (cwd, ...args) => spawnSync('git', ['-c', 'safe.directory=*', '-C', cwd, ...args], { encoding: 'utf8', maxBuffer: 1 << 28 });

// Files stored with CRLF inside git ("i/crlf"). Windows-only script types are expected to be CRLF in the
// working tree, but should still be stored as LF, with eol=crlf in .gitattributes.
export function crlfFiles(eolListing) {
  return eolListing.split('\n').map((line) => /^i\/(\S+)\s+w\/\S+\s+attr\/.*?\t(.+)$/.exec(line)).filter((found) => found && found[1] === 'crlf').map((found) => found[2]);
}

// The bash to use for "bash -n". On Windows, "bash" on PATH is often WSL's bash (C:\Windows\System32\bash.exe),
// which cannot read Windows paths; Git for Windows ships its own bash next to git.
export function findBash(platform = process.platform) {
  if (platform !== 'win32') return spawnSync('bash', ['--version'], { encoding: 'utf8' }).status === 0 ? 'bash' : '';
  const exec = spawnSync('git', ['--exec-path'], { encoding: 'utf8' }).stdout?.trim();
  if (exec) {
    for (let dir = path.resolve(exec); dir !== path.dirname(dir); dir = path.dirname(dir)) {
      const candidate = path.join(dir, 'bin', 'bash.exe');
      if (fs.existsSync(candidate)) return candidate;
    }
  }
  return '';
}

export function defaultCommands(root) {
  try {
    const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
    if (pkg.scripts && pkg.scripts.test) return ['npm test'];
  } catch { /* no package.json */ }
  return [];
}

export function main(argv = process.argv.slice(2)) {
  if (argv.includes('--help') || argv.includes('-h')) {
    console.log(fs.readFileSync(new URL(import.meta.url), 'utf8').split('\n').slice(1).join('\n').split(/\n(?!\/\/)/)[0].split('\n').map((line) => line.replace(/^\/\/ ?/, '')).join('\n'));
    return 0;
  }
  const args = [...argv];
  const runs = [];
  for (let at = args.indexOf('--run'); at >= 0; at = args.indexOf('--run')) {
    if (args[at + 1] === undefined) { console.error('--run needs a command.'); return 2; }
    runs.push(args[at + 1]); args.splice(at, 2);
  }
  const keep = args.includes('--keep');
  const showOutput = args.includes('--show-output');
  const json = args.includes('--json');
  const rest = args.filter((arg) => !['--keep', '--json', '--show-output'].includes(arg));
  if (rest.length !== 1 || rest[0].startsWith('--')) { console.error('Usage: node rehearse.mjs <repo folder> [--run "command"]... [--show-output] [--keep] [--json]'); return 2; }
  const root = path.resolve(rest[0]);
  if (git(root, 'rev-parse', 'HEAD').status !== 0) { console.error(`${root} is not a git repository with a commit; commit first, then rehearse.`); return 2; }
  const checks = [];
  const check = (name, ok, detail = '') => { checks.push({ name, ok, detail }); if (!json) console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${detail ? '  ' + detail : ''}`); };
  const dirty = git(root, 'status', '--porcelain').stdout.trim();
  if (dirty && !json) console.log(`note uncommitted changes in ${root} are not part of the rehearsal:\n${dirty.split('\n').slice(0, 10).map((line) => '     ' + line).join('\n')}`);
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'github-butler-rehearsal-'));
  const clone = path.join(temp, path.basename(root));
  const cloned = spawnSync('git', ['-c', 'safe.directory=*', 'clone', '-q', '-c', 'core.autocrlf=false', '-c', 'core.eol=lf', root, clone], { encoding: 'utf8' });
  check('fresh clone with LF line endings', cloned.status === 0, cloned.status === 0 ? '' : cloned.stderr.trim());
  if (cloned.status === 0) {
    const commands = runs.length ? runs : defaultCommands(clone);
    if (!commands.length && !json) console.log('note no commands given and no npm test script found; only the repository checks run. Pass the CI steps with --run.');
    for (const command of commands) {
      const ran = spawnSync(command, { cwd: clone, shell: true, encoding: 'utf8', maxBuffer: 1 << 28, env: { ...process.env, CI: 'true' } });
      const tail = `${ran.stdout || ''}${ran.stderr || ''}`.trim().split('\n').slice(-12).join('\n');
      check(`run: ${command}`, ran.status === 0, ran.status === 0 ? '' : `exit ${ran.status}\n${tail}`);
      if (showOutput && !json) console.log(`${`${ran.stdout || ''}${ran.stderr || ''}`.trim().split('\n').slice(-40).map((line) => '     | ' + line).join('\n')}`);
      if (showOutput) checks[checks.length - 1].output = `${ran.stdout || ''}${ran.stderr || ''}`.slice(-4000);
    }
    const diff = git(clone, 'diff', '--stat').stdout.trim();
    check('the commands changed no committed file', !diff, diff);
    const status = git(clone, 'status', '--porcelain').stdout.trim();
    check('the commands left no untracked files (or .gitignore covers them)', !status, status.split('\n').slice(0, 10).join('\n'));
    const modes = git(clone, 'ls-files', '-s').stdout.split('\n').filter((line) => /\t.+\.(sh|bash)$/.test(line));
    const notExec = modes.filter((line) => !line.startsWith('100755')).map((line) => line.split('\t')[1]);
    check('shell scripts are executable in git (100755)', !notExec.length, notExec.join(', '));
    const crlf = crlfFiles(git(clone, 'ls-files', '--eol').stdout);
    check('no text file is stored with CRLF', !crlf.length, crlf.slice(0, 10).join(', '));
    const bash = findBash();
    if (!bash && !json) console.log('note bash was not found, so the shell scripts were not parse-checked (bash -n)');
    if (bash) {
      const bad = modes.map((line) => line.split('\t')[1]).filter((file) => spawnSync(bash, ['-n', path.join(clone, file)], { encoding: 'utf8' }).status !== 0);
      check('shell scripts parse (bash -n)', !bad.length, bad.join(', '));
    }
    const commits = git(clone, 'rev-list', '--count', 'HEAD').stdout.trim();
    const tags = git(root, 'tag').stdout.split('\n').filter(Boolean);
    if (!json) console.log(`note ${commits} commit${commits === '1' ? '' : 's'} on ${git(clone, 'branch', '--show-current').stdout.trim()}; tags: ${tags.join(', ') || 'none'}`);
  }
  if (keep) { if (!json) console.log(`Clone kept at ${clone}`); } else fs.rmSync(temp, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  const ok = checks.every((item) => item.ok);
  if (json) console.log(JSON.stringify({ ok, checks, clone: keep ? clone : '' }));
  else console.log(ok ? 'Rehearsal passed.' : 'Rehearsal FAILED.');
  return ok ? 0 : 1;
}

const direct = process.argv[1] && (() => { try { return pathToFileURL(fs.realpathSync(process.argv[1])).href.toLowerCase() === import.meta.url.toLowerCase(); } catch { return false; } })();
if (direct) process.exit(main());
