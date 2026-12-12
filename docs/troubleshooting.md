# Troubleshooting

Each entry was met for real on 2026-12-12 unless it says "from documentation". Install problems are in the [install guide](install.md#install-problems).

## Preview

**The phone image is cut off on the right, or wider than 780 px.**
The browser ignored the window size. Below about 500 px, `--window-size` is not honoured on Windows. `preview.mjs` uses device emulation instead, so this should not happen with it. If a note says `the page is N px wide in a 390 px window`, the page itself overflows: give images a `width`, break long URLs, or wrap wide content.

**A note says tables or code blocks are wider than the screen.**
On a phone, visitors have to scroll them sideways. Use fewer columns (a list often reads better), shorter cells, or shorter code lines.

**"No Chrome, Chromium or Edge was found."**
Set `BROWSER_PATH` to the browser program, for example `BROWSER_PATH="/usr/bin/chromium"`, or `$env:BROWSER_PATH = 'C:\Program Files\Google\Chrome\Application\chrome.exe'`.

**"the browser did not start" on Linux.**
As root, or in a container, Chrome needs `--no-sandbox`: set `GITHUB_BUTLER_NO_SANDBOX=1`. Snap Chromium may not be able to use a profile in `/tmp`; use a non-snap Chrome (from documentation).

**Bold text looks far too heavy.**
Headless Chrome on Windows picks a wrong face for bold Segoe UI. `preview.mjs` serves the real Segoe UI files from the Windows font folder. If its note says they were not found, check `C:\Windows\Fonts\seguisb.ttf` and `segoeuib.ttf`.

**"the Markdown stylesheet did not load".**
No network to cdnjs.cloudflare.com. The image is unstyled; do not show it.

**"GitHub did not render the Markdown" / `invalid API endpoint: "C:/Program Files/Git/markdown"`.**
In Git Bash, an API path with a leading slash is turned into a Windows path. `preview.mjs` already writes `markdown` without the slash; do the same in your own `gh api` calls. Otherwise check `gh auth status`.

**A workflow badge is a broken image.**
It cannot exist until the repository exists and the workflow has run. Use `--ci-standin`, and tell the owner that the badge is simulated.

**A badge's text is unreadable.**
Shields.io switches to white text on colours below its brightness cut-off. Use a darker shade of the colour (for example `#007A8F` instead of `#00D9FF`).

**Images are split into parts.**
One capture cannot be much taller than about 16,000 pixels, and the chat shrinks images taller than about 8,000. Parts are at most 8,000 by default (`--max-pixels`). On the phone, each part repeats the last 40 px of the one before. Look at the seams.

## Scan and links

**The scan flags ordinary prose because of a machine or folder name.**
Make that pattern case-sensitive (leave out `"flags": "i"`).

**The scan flags a doc that explains the no-AI-credit rule.**
Put the trailer in `inline code`, add `butler-scan: allow ai-credit` on the line, or add an allow rule to `.butler-scan.json`.

**`exec-bit`: the script is 100644.**
Windows checkouts have `core.filemode=false`, so git never sees the exec bit. Run `git add --chmod=+x path/to/script.sh`.

**`CASE` from links.mjs, but the link works locally.**
Windows and macOS ignore case; GitHub does not. Match the file name exactly.

## Rehearsal and WSL

**WSL: "node: command not found" even with `bash -lc`.**
Node came from nvm, which a non-interactive shell does not load. Run `. "$HOME/.nvm/nvm.sh"` first.

**Git Bash turns `/mnt/c/...` into `C:/Program Files/Git/mnt/c/...`.**
Put `MSYS_NO_PATHCONV=1` in front of the command.

**WSL git: "detected dubious ownership".**
The repository on `/mnt/c` belongs to another user as WSL sees it. The scripts pass `-c safe.directory=*`. In your own commands, use `git -c safe.directory='*' ...`.

**`bash -n` fails on every script on Windows.**
The `bash` on the PATH is often WSL's (`C:\Windows\System32\bash.exe`), which cannot read Windows paths. `rehearse.mjs` uses the bash that comes with Git for Windows instead. Without a bash it skips the `bash -n` line silently, so check that the line is there.

**The rehearsal fails with untracked files.**
A CI step writes files that `.gitignore` does not cover, or a generated file in the commit is stale. Fix `.gitignore`, or rebuild and commit.

## Publishing

**`HTTP 403: Repository has been locked` right after making the repository public.**
This is a short lock after a visibility change. Retry with a backoff for up to about two minutes. The publish scripts retry automatically.

**Pushing workflows is refused.**
The `gh` token lacks the `workflow` scope. The owner runs `gh auth refresh -s workflow`.

**A failed step went unnoticed.**
Piping a stage to `tail` or `Out-Null` hides its exit code. Run stages without pipes, and check `$LASTEXITCODE` or use `set -o pipefail`.

**The contributors list shows someone else.**
A commit was made with another identity, or with an AI co-author trailer. While the repository is private, rewrite the history (one commit, `--amend`) and `repush`. Once it is public, ask the owner before rewriting anything. The list can also lag for a while after a push (from documentation).

## Shells on Windows

- `git commit -F -` with a PowerShell here-string fails. Write the message to a file and use `git commit -F <file>`.
- `install.ps1` is blocked by the default execution policy. Run it as `powershell -ExecutionPolicy Bypass -File .\install.ps1`.
- In Windows PowerShell 5, `> file` re-encodes output and corrupts binary data. Use `pwsh`.
- In bash heredocs and `node -e` strings, `\\b` once turned into a backspace character. Write scripts to files.
- Keep test paths inside one scratch folder and never use `..` in them. A test path like `C:\nope\..\x` created folders at a drive root.
