# Prepare: get a project ready for its first public push

The full checklist the agent follows, with the reasons, is [`skills/github-butler/references/prepublish-checklist.md`](../skills/github-butler/references/prepublish-checklist.md). This page explains the four tools that do the mechanical parts. All four work on local files only and send nothing anywhere.

You usually just ask the agent: *"Get this project ready for its first public push."*

## The order

1. The agent asks you the open decisions in one message, with defaults: name and spelling, credit line, license, images, logos, About text, topics, clean history.
2. Start a clean history if the old one should not be published (`fresh-repo.mjs`).
3. Set the repository identity, `.gitattributes`, the exec bits and `.gitignore`.
4. Scan (`scan.mjs`) and fix everything it finds.
5. Docs truth pass: run every documented command in a scratch copy.
6. Status honesty, community files, About text, topics, social image, release notes.
7. Links (`links.mjs`).
8. Commit once, tag, and rehearse CI in a fresh clone (`rehearse.mjs`).
9. Preview the committed state and ask you to approve.

## scan.mjs: private data, secrets and AI credits

```bash
node <skill>/scripts/scan.mjs <repo> --config <private.json> \
  --expect-author "login <login@users.noreply.github.com>"
```

<p align="center"><img src="images/guide-scan.png" width="620" alt="Terminal: scan.mjs on a made-up sample project. Five errors: a Windows home folder path, an AWS access key id, the owner's machine name from a private pattern, install.sh not executable in git, and a Co-Authored-By trailer in a commit. Three warnings: an email address, a hard-coded credential and a non-noreply commit identity. The summary line reads 5 errors, 3 warnings, and the exit code is 1."></p>
<p align="center"><sub>A real run on a made-up sample project with planted problems. All names, paths, the email and the key are fake.</sub></p>

**What it checks:**
- every file `git add -A` would publish: tracked files plus new files `.gitignore` does not exclude. Outside a git repository, every file except `.git` and `node_modules`;
- every commit message, and every author and committer identity reachable from HEAD;
- every annotated tag's message and tagger;
- files that earlier commits contained but HEAD no longer has, because they are published with the history.

**Options:**
- `--config <file>`: your private patterns (below). Can be given more than once. `GITHUB_BUTLER_SCAN_CONFIG` does the same from the environment.
- `--expect-author "Name <email>"`: the identity every commit must have.
- `--text-file <file>`: also checks text that is published somewhere else, such as release notes or the About text. Can be given more than once.
- `--no-history`: checks the files only, not the commits and tags.
- `--strict`: warnings fail too. The publish preflight uses this.
- `--json`: machine-readable output.

Exit code: 1 when there are errors (or warnings, with `--strict`), 0 otherwise, 2 for bad usage.

**Rules:**
- `secret` (error): private keys; AWS, GitHub, Slack, Anthropic, OpenAI and Google keys. A hard-coded credential is a warning.
- `ai-credit` (error): `Co-Authored-By` trailers, "generated with" tool credits, tool attribution addresses, an AI named in an author field. Wording that credits an AI is a warning.
- `local-path` (error or warning): Windows, macOS and Linux home folder paths, Git Bash and WSL paths. Placeholders like `<name>` pass.
- `email` (warning): addresses other than GitHub noreply and example domains.
- `identity` (error with `--expect-author`, else a warning): commits by anyone else, or not from a noreply address.
- `file-name`: a file named `claude.md` (error); spaces in names (warning).
- `exec-bit` (error): `.sh` files not stored as 100755.
- `leftover` (error): `node_modules/`, `dist/`, `.env`, logs, backups, OS files.
- `png-metadata` (warning): PNG text, time and EXIF chunks.
- `large-file`: over 5 MB (warning), over 50 MB (error).
- `conflict` (error): merge conflict markers.
- Your own patterns, from `--config`, at the level you set.

### Private patterns

Private patterns go in a JSON file kept **outside** the repository. Committing it would publish exactly what it protects. Copy [`assets/private-scan.example.json`](../skills/github-butler/assets/private-scan.example.json):

```json
{
  "patterns": [{ "id": "owner-private", "pattern": "Real Name|MyPC",
                 "message": "the owner's name or machine", "private": true }],
  "names": [{ "wrong": "MyProject", "right": "my-project" }],
  "expectAuthor": "login <login@users.noreply.github.com>"
}
```

- `"private": true` prints `(private pattern)` instead of the matched text.
- `"flags": "i"` makes a pattern case-insensitive. Keep machine and folder names case-sensitive, because ordinary prose uses the same words in lower case.
- `"severity": "warn"` makes a pattern a warning instead of an error.
- `names` flags the wrong spelling of the project name.

Your name belongs in some files: LICENSE, the README credit line, package manifests. Allow it there in the same file: `"allow": [{ "rule": "owner-private", "path": "LICENSE", "text": "Real Name" }]`. `path` is a glob, and `text` limits the allowance to lines that contain it.

### Allowing a finding on purpose

- In Markdown, text inside `inline code` does not count as an AI credit, because a doc that explains the rule has to name the trailer.
- Put `butler-scan: allow <rule>` in a comment on the line. It must name the rule. It never allows `secret`, and it is ignored in commit and tag messages.
- Or commit a `.butler-scan.json` with `{ "allow": [{ "rule": "email", "path": "docs/**", "text": "Jane Example" }] }`. Its `text` values are published, so use sample text only.

## links.mjs: links and anchors as GitHub resolves them

```bash
node <skill>/scripts/links.mjs <repo>
```

<p align="center"><img src="images/guide-links.png" width="620" alt="Terminal: links.mjs on the made-up sample project reports three broken links in README.md line 16: CASE for docs/Setup.md, whose letter case differs from the file on disk; MISSING for docs/faq.md; and ANCHOR for #usage-guide, which matches no heading. Exit code 1."></p>
<p align="center"><sub>A real run on the same made-up sample project, which has three planted broken links.</sub></p>

For every relative link and image in every published Markdown file it reports:
- `MISSING`: no such file or folder.
- `CASE`: the path's letter case differs from the file on disk. Windows and macOS find it; GitHub does not.
- `UNPUBLISHED`: the target exists but is ignored or not added.
- `OUTSIDE`: the link climbs out of the repository.
- `ANCHOR`: no heading or id with that name.

Heading ids follow GitHub's rule, checked against GitHub's own output for a fixture of awkward headings. Web links are not fetched. `--json` gives machine-readable output. Exit code: 1 when a link is broken, 0 otherwise, 2 for bad usage.

## rehearse.mjs: CI in a fresh clone

```bash
node <skill>/scripts/rehearse.mjs <repo> --run "npm test" --run "npm run build"
```

<p align="center"><img src="images/guide-rehearse.png" width="620" alt="Terminal: rehearse.mjs on the made-up sample project with --show-output. Fresh clone ok, npm test ok with its output shown, no committed file changed, no untracked files, no CRLF files, shell scripts parse; one FAIL: install.sh is not executable in git (100755). Rehearsal FAILED, exit code 1."></p>
<p align="center"><sub>A real run on Windows 10 on the made-up sample project. The test passes, but the planted install.sh is not executable in git.</sub></p>

It clones the **committed** state with `core.autocrlf=false`, as a Linux runner sees it. Uncommitted changes are reported and left out. Then it runs each `--run` command in the clone, in order, with `CI=true`. With no `--run`, it runs `npm test` if `package.json` has a test script. Then it checks:
- no committed file changed (stale generated files show up here);
- no untracked file appeared (`.gitignore` gaps);
- `.sh` files are 100755 and parse with `bash -n` (on Windows, with Git for Windows' own bash);
- no text file is stored with CRLF.

Options:
- `--show-output`: prints what each command printed. A command passes on its exit code alone, so use this to check that a documented command prints what the docs say.
- `--keep`: keeps the clone (in the system temp folder) for inspection.
- `--json`: machine-readable output.

To rehearse the Linux leg from Windows, run it in WSL. If Node came from nvm, load nvm first:

```bash
wsl -d Ubuntu -- bash -lc '. "$HOME/.nvm/nvm.sh" && cd "/mnt/c/path/to/repo" && node skills/github-butler/scripts/rehearse.mjs .'
```

From Git Bash, put `MSYS_NO_PATHCONV=1` in front, or the `/mnt/c` path is rewritten.

## fresh-repo.mjs: a clean history

```bash
node <skill>/scripts/fresh-repo.mjs <old folder> <new folder> \
  --name login --email login@users.noreply.github.com --bundle <backup.bundle>
```

It copies what `git add -A` would publish into a new folder. It starts a repository there on `main`, with that identity and `core.autocrlf false`, and lists the files that were executable so you can stage them with `git add --chmod=+x`. It commits nothing.

The old folder stays as the archive. `--bundle` backs up its full history first. The tool refuses an existing target folder and never changes the source.
