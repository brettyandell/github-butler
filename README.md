<p align="center"><img src=".github/assets/github-butler-banner.svg" width="830" alt="github-butler: your repo, served perfectly"></p>

<p align="center">An agent skill that shows how a repository will look on GitHub before you push it, prepares the project for its first public push, and then publishes it only when you approve.</p>

<p align="center">
<a href="https://github.com/brettyandell/github-butler/actions/workflows/ci.yml"><img src="https://github.com/brettyandell/github-butler/actions/workflows/ci.yml/badge.svg" alt="CI status"></a>
<a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-B8462B?labelColor=2B1D14" alt="MIT license"></a>
<img src="https://img.shields.io/badge/node-18%2B-B8462B?labelColor=2B1D14" alt="Node.js 18 or later">
<img src="https://img.shields.io/badge/dependencies-none-B8462B?labelColor=2B1D14" alt="No dependencies">
</p>

<p align="center"><a href="#install">Install</a> · <a href="#the-four-jobs">The four jobs</a> · <a href="#what-the-preview-is-and-is-not">Preview fidelity</a> · <a href="#limits">Limits</a> · <a href="docs/README.md">Docs</a></p>

<p align="center"><img src="docs/images/repo-desktop.png" width="830" alt="Preview of this repository's GitHub home page at desktop width, dark theme: header, file list and About box with topics"></p>

## Why

A project's first public push is when mistakes cost the most. A README can look fine locally and break on GitHub. A phone layout can be cut off at the side. An old commit can hold a personal email, a doc can hold a home folder path, and a script can lose its executable bit. github-butler gives an agent the procedure and the tools to catch these before anything leaves your computer.

## Install

You need Node.js 18 or later, git, and the [GitHub CLI](https://cli.github.com) signed in (`gh auth login`). The preview also needs Chrome, Chromium or Edge. There are no npm packages.

```powershell
# Windows (PowerShell)
git clone https://github.com/brettyandell/github-butler
powershell -ExecutionPolicy Bypass -File .\github-butler\install.ps1
```

```bash
# macOS, Linux, Git Bash
git clone https://github.com/brettyandell/github-butler
bash ./github-butler/install.sh
```

This installs for Claude Code. Start a new session and ask, for example, *"Preview how this repo will look on GitHub."*

The **[install guide](docs/install.md)** covers checking the prerequisites, other agents (Codex, Gemini CLI, Antigravity, Copilot), the Claude Code plugin route, updating, uninstalling and fixing install problems.

## The four jobs

<p align="center"><img src="docs/images/guide-four-jobs.svg" width="520" alt="The four jobs in order. 1 Preview: see it as GitHub will show it (preview.mjs). 2 Prepare: make it safe to publish (scan.mjs, links.mjs, rehearse.mjs, fresh-repo.mjs). Then you approve in chat. 3 Publish: private first, public after CI (publish.ps1, publish.sh). 4 Announce: a LinkedIn post and carousel; you post it (social.mjs)."></p>

- **[Preview](docs/preview.md):** renders the README and any Markdown file with GitHub's own renderer, and draws the repository page around it. Captures desktop and phone images, dark or light, plus a gallery page.
- **[Prepare](docs/prepare.md):** a checklist with tools: a scan for private data, secrets and AI credits; a link and anchor check; a fresh-clone CI rehearsal; a clean history if needed. `release-prep.mjs` then renders the images, commits, tags, reinstalls and runs every check in one go.
- **[Publish](docs/publish.md):** only after you approve in chat. Creates the repository private, pushes, waits for CI, then makes it public, applies settings and publishes the release. If CI fails, it stays private.
- **[Announce](docs/announce.md):** the agent drafts a LinkedIn post in your voice and renders a branded carousel (PNGs and a PDF) and a feed preview. You edit and post it yourself.

More: [Troubleshooting](docs/troubleshooting.md) · [Development](docs/development.md) · [All docs](docs/README.md)

### Preview examples

These were made by running the tool on this repository:

<p align="center">
<img src="docs/images/repo-phone.png" width="280" alt="Preview of this repository's GitHub home page at phone width (390 px), dark theme: About box first, then the file list">
&nbsp;
<img src="docs/images/file-phone.png" width="280" alt="Preview of the docs/preview.md guide in GitHub's file view at phone width, dark theme">
</p>
<p align="center"><sub>Left: the repository page on a phone. Right: a docs page in GitHub's file view on a phone.</sub></p>

```bash
node skills/github-butler/scripts/preview.mjs . README.md docs/preview.md \
  --slug brettyandell/github-butler --out /tmp/gb-preview --crop 1500 --ci-standin \
  --about "Agent skill that previews how a repository will look on GitHub and prepares it for its first public push." \
  --topics agent-skills,claude-skills,claude-code,github,readme,preview,open-source,release-automation
```

The desktop image above was made the same way with `--widths desktop --crop 1010`, so it stops at the end of the file list.

### Scan example

<p align="center"><img src="docs/images/guide-scan.png" width="620" alt="Terminal: scan.mjs on a made-up sample project. Five errors: a Windows home folder path, an AWS access key id, the owner's machine name from a private pattern, install.sh not executable in git, and a Co-Authored-By trailer in a commit. Three warnings: an email address, a hard-coded credential and a non-noreply commit identity. Exit code 1."></p>
<p align="center"><sub>A real run on a made-up sample project with planted problems. All names, paths, the email and the key are fake.</sub></p>

## What the preview is and is not

- **GitHub's own output:** the Markdown HTML. It comes from GitHub's Markdown API in the mode GitHub uses for files, plus the alert boxes and task checkboxes that github.com adds to files.
- **A copy of GitHub's styles:** [github-markdown-css](https://github.com/sindresorhus/github-markdown-css) 5.8.1.
- **A stand-in:** the page around the Markdown: header, file list, About box, tabs, counts and Languages bar. It is drawn from your local repository and laid out to measurements of a signed-out github.com repository page taken on 2026-12-12. Every image says so in a banner at the top.

**What is sent where:** the text of each previewed Markdown file goes to `api.github.com` under your `gh` login. The browser loads the stylesheet from cdnjs and any remote images your Markdown links to. Nothing else leaves your computer. The scan, link check, rehearsal and fresh-repo tools are local only.

## Limits

- The preview shows mermaid diagrams, math, maps and 3D models as source, because github.com draws them in the browser. It cannot show the live CI badge before the first run, the social preview card, real star or fork counts, or GitHub's exact Languages bar.
- **Windows 10:** the tests, scan, links, rehearsal, preview, slides, feed preview and both installers (PowerShell 7 and Windows PowerShell 5.1) were run.
- **Linux (WSL Ubuntu, Node 24):** the tests, scan, links, rehearsal and `install.sh` were run. The preview and slides were not (no browser there).
- **macOS:** nothing has been run yet. Fonts in the preview should match Mac visitors, but this is untested.
- **CI** is set up to run the tests, scan, links and installers on Linux, Windows and macOS with Node 18 to 24. It runs after the first push and has not run yet. It does not run the rehearsal or the preview.
- **Publish:** preflight was run, signed in, on test repositories and on this repository. The GitHub stages of these scripts have not run live. The project-specific script they were generalised from ran every stage live once. See [Publish](docs/publish.md).
- **Announce:** the LinkedIn feed preview is a stand-in frame that was not measured against LinkedIn. The slides and feed preview were tested on Windows only. Nothing has been posted with them yet.

Full status: [Tested where](docs/README.md#tested-where).

## Safety rules built into the skill

- Nothing is pushed, created, made public or released without your approval in chat for that repository. The publish scripts refuse those stages unless they get `-Approve owner/name` matching the config, and unless the `origin` remote is missing or points to that repository.
- The agent never types credentials; it tells you which `gh` command to run.
- No AI is credited as author, co-author or generator, and no `Co-Authored-By` trailers.
- No file named `claude.md` in a published repository.

<p align="center"><img src=".github/assets/github-butler-stripes.svg" width="830" alt=""></p>

## Development

```bash
npm test                          # offline tests
GITHUB_BUTLER_LIVE=1 npm test     # also renders through GitHub and captures with the browser
```

See [docs/development.md](docs/development.md) for the layout, the release checklist and how to re-measure GitHub's page.

<p align="center"><sub>Created by <a href="https://github.com/brettyandell">Brett Yandell</a></sub></p>
<p align="center"><sub>MIT © 2026 Brett Yandell · github-butler is an independent project and is not affiliated with or endorsed by GitHub.</sub></p>
