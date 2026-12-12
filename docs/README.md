# github-butler documentation

<p align="center"><img src="images/guide-four-jobs.svg" width="460" alt="The four jobs in order: 1 Preview (preview.mjs), 2 Prepare (scan.mjs, links.mjs, rehearse.mjs, fresh-repo.mjs), then you approve in chat, 3 Publish (publish.ps1, publish.sh), 4 Announce (social.mjs)."></p>

- **[Install](install.md):** prerequisites and how to check them, every installer target, the plugin route, update, uninstall, install problems.
- **[Preview](preview.md):** repository page and file images at desktop and phone widths, the gallery, the notes, and what is GitHub's own output.
- **[Prepare](prepare.md):** the pre-publish checklist and its four local tools: scan, links, rehearse, fresh-repo.
- **[Publish](publish.md):** the one-approval pipeline: config, preflight, stages, recovery, what has run live.
- **[Announce](announce.md):** a LinkedIn post and carousel: slide spec, rendering, feed preview.
- **[Troubleshooting](troubleshooting.md):** known problems and their fixes, from browsers to `gh` to Windows shells.
- **[Development](development.md):** repository layout, tests, re-measuring GitHub's page, the release checklist.

The agent's own instructions are in [`skills/github-butler/SKILL.md`](../skills/github-butler/SKILL.md). The facts behind them are in [`skills/github-butler/references/`](../skills/github-butler/references/). Each fact is marked as verified by running it, or taken from documentation, and dated.

## Tested where

Status on 2026-12-12. "CI" means the workflow in `.github/workflows/ci.yml`. It runs the tests, scan, links and installers on Linux, Windows and macOS with Node 18, 20, 22 and 24. It runs after the first push and **has not run yet**.

**Windows 10**
- `preview.mjs` with Chrome: run. Fonts match Windows visitors (Segoe UI).
- `scan.mjs`, `links.mjs`, `rehearse.mjs`, `fresh-repo.mjs`: run.
- `install.ps1`: run in PowerShell 7 and Windows PowerShell 5.1. `install.sh`: run in Git Bash.
- `social.mjs` (slides, PDF, feed preview): run.
- `publish.ps1` / `publish.sh` preflight: run, signed in, on test repositories and on this repository.

**Linux (WSL Ubuntu, Node 24)**
- Tests, `scan.mjs`, `links.mjs`, `rehearse.mjs`, `install.sh`: run.
- `preview.mjs` and `social.mjs`: rendering not run (no browser there). Their offline tests run in CI after the first push.

**macOS**
- Nothing run yet. CI covers the tests, scan, links and `install.sh` after the first push.
- `preview.mjs`: browser paths and fonts written from documentation. Fonts should match Mac visitors (the system font), but this is untested.
- `social.mjs`: offline tests run in CI after the first push; rendering not run.

**Everywhere**
- The GitHub stages of `publish.ps1` / `publish.sh` (private, ci, public, release, verify, repush) have not run live. The project-specific script they were generalised from ran the private, ci, public, release and verify stages live once. `repush` has never run.
- `rehearse.mjs` is not run by CI.
- The Claude Code plugin install has not been tried (the repository is not public yet).
