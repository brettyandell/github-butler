#!/usr/bin/env node
// github-butler fresh-repo: starts a clean history for a project whose existing history should not be
// published (private data, AI co-author trailers, a different identity). It copies what "git add -A"
// would publish into a NEW folder, starts a new repository there on main with a repo-local identity,
// and leaves the old folder untouched as the archive.
//
//   node fresh-repo.mjs <source folder> <new folder> --name <git user.name> --email <git user.email> [--bundle <file>]
//
// --bundle writes a full backup of the source history (git bundle) before anything else.
// It refuses when the new folder already exists. It never deletes or changes the source.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

export function main(argv = process.argv.slice(2)) {
  if (argv.includes('--help') || argv.includes('-h')) {
    console.log(fs.readFileSync(new URL(import.meta.url), 'utf8').split('\n').slice(1).join('\n').split(/\n(?!\/\/)/)[0].split('\n').map((line) => line.replace(/^\/\/ ?/, '')).join('\n'));
    return 0;
  }
  const args = [...argv];
  const option = (name) => { const at = args.indexOf(name); if (at < 0) return ''; const value = args[at + 1] || ''; args.splice(at, 2); return value; };
  const name = option('--name');
  const email = option('--email');
  const bundle = option('--bundle');
  if (args.length !== 2 || !name || !email) { console.error('Usage: node fresh-repo.mjs <source folder> <new folder> --name <git user.name> --email <git user.email> [--bundle <file>]'); return 2; }
  const source = path.resolve(args[0]);
  const target = path.resolve(args[1]);
  if (fs.existsSync(target)) { console.error(`${target} already exists; choose a new folder.`); return 1; }
  if (target.startsWith(source + path.sep)) { console.error('The new folder must not be inside the source folder.'); return 1; }
  const list = spawnSync('git', ['-C', source, 'ls-files', '-z', '--cached', '--others', '--exclude-standard'], { encoding: 'utf8', maxBuffer: 1 << 28 });
  if (list.status !== 0) { console.error(`${source} is not a git repository.`); return 1; }
  if (bundle) {
    const made = spawnSync('git', ['-C', source, 'bundle', 'create', path.resolve(bundle), '--all'], { encoding: 'utf8' });
    if (made.status !== 0) { console.error(`The backup bundle failed: ${made.stderr.trim()}`); return 1; }
    console.log(`Backup of the old history: ${path.resolve(bundle)}`);
  }
  const files = list.stdout.split('\0').filter(Boolean).filter((file) => fs.existsSync(path.join(source, file)));
  const modes = new Map(spawnSync('git', ['-C', source, 'ls-files', '-s', '-z'], { encoding: 'utf8', maxBuffer: 1 << 28 }).stdout.split('\0').filter(Boolean).map((entry) => [entry.split('\t')[1], entry.split(' ')[0]]));
  for (const file of files) {
    const to = path.join(target, file);
    fs.mkdirSync(path.dirname(to), { recursive: true });
    fs.copyFileSync(path.join(source, file), to);
  }
  const git = (...rest) => { const run = spawnSync('git', ['-C', target, ...rest], { encoding: 'utf8' }); if (run.status !== 0) throw new Error(run.stderr.trim()); return run.stdout.trim(); };
  git('init', '-q', '-b', 'main');
  git('config', 'user.name', name);
  git('config', 'user.email', email);
  git('config', 'core.autocrlf', 'false');
  const executable = [...modes].filter(([, mode]) => mode === '100755').map(([file]) => file).filter((file) => files.includes(file));
  console.log(`Copied ${files.length} files to ${target} and started a new repository on main as ${name} <${email}>.`);
  if (executable.length) console.log(`These were executable in the old index; stage them with: git add --chmod=+x ${executable.join(' ')}`);
  console.log('Nothing is committed yet. Run the scan, check .gitattributes, then commit with a message file (git commit -F <file>).');
  return 0;
}

const direct = process.argv[1] && (() => { try { return pathToFileURL(fs.realpathSync(process.argv[1])).href.toLowerCase() === import.meta.url.toLowerCase(); } catch { return false; } })();
if (direct) process.exit(main());
