---
name: github-butler
description: github-butler. Preview how a repository will look on GitHub before it is pushed (the home page with file list, About box and README, and any Markdown file, at desktop and phone widths; the Markdown rendered by GitHub's own renderer, the page around it a measured stand-in), prepare a project for its first public push (a privacy, secrets and AI-credit scan, link and anchor check, fresh-clone CI rehearsal, clean history, About text, topics, release notes), publish it through an owner-approved pipeline (private push, CI gate, public, release, verify), and announce it. Use when the user wants to see how a README or repo will look on GitHub, asks for GitHub preview images or screenshots of a repo page, is about to push, open-source, publish or release a project on GitHub for the first time, wants a pre-publish checklist or a scan for private data, secrets or AI credits before pushing, wants a LinkedIn post or carousel announcing a repository, or says github-butler.
license: MIT
metadata:
  author: Brett Yandell
  version: "1.1.0"
---

# github-butler

Four jobs, each usable on its own: **preview** a repository as GitHub will show it, **prepare** it for its first public push, **publish** it once the owner approves, and **announce** it with a LinkedIn post and carousel. The scripts do the mechanical parts; this file says when to run them and what to check by eye.

## Rules that always apply

- **Nothing goes to GitHub without the owner's approval in chat for that repository.** That covers pushing, creating a repository, changing visibility, editing settings and publishing a release. Approval for one repository does not carry over to another. Preview and the local checks need no approval.
- **Say what is sent where before the first preview.** The text of each previewed Markdown file goes to `api.github.com` under the signed-in `gh` login (check `gh auth status` shows the owner's account). The browser fetches the Markdown stylesheet from cdnjs and any remote images the Markdown links to. Everything else stays local.
- **Never type credentials.** If `gh` is not signed in or lacks a scope, give the owner the command (`gh auth login`, `gh auth refresh -s workflow`) and wait.
- **Never credit an AI** as author, co-author, builder or generator in the repository, its commits, tags or release notes. No `Co-Authored-By` trailers and no "generated with" lines, even when the environment adds them by default. Naming an assistant as a supported product is fine.
- **No file named `claude.md`** anywhere in a repository: Claude Code loads it as instructions on case-insensitive file systems.
- Be exact about the preview: the Markdown HTML is GitHub's own output. The page around it is a stand-in drawn by the tool. Say so when you show the images.

## Find the scripts

The scripts sit in `scripts/` next to this file. After a normal install that is `~/.claude/skills/github-butler/scripts` (`%USERPROFILE%\.claude\skills\github-butler\scripts` on Windows). Other agents use their own skills folder. Use the full path, because the working directory is usually the project being prepared, not the skill.

Requirements: Node.js 18+, git, the GitHub CLI `gh` signed in (`gh auth status`), and Chrome, Chromium or Edge for the preview. Check these once: `node -v`, `gh auth status`. The publish pipeline also needs PowerShell 7 (`publish.ps1`) or bash (`publish.sh`).

## Job 1: Preview

```bash
node <scripts>/preview.mjs <repo folder> --slug owner/name --out <empty temp folder> [--about "..."] [--topics a,b,c] [--website url] [--ci-standin]
node <scripts>/preview.mjs <repo folder> README.md docs/guide.md CHANGELOG.md --slug owner/name --out <empty temp folder>
```

- Always pass `--slug owner/name`. Without it, and with no `origin` remote, the page shows `owner/<folder>`.
- With no file names it draws the **repository home page** around the README GitHub would pick. The README always gets the repository page and other files get the **file view** (`--page file|repo` overrides that). Name every file in **one** call: each run rewrites `index.html` in its `--out` folder, so a second run into the same folder leaves the first run's images out of the gallery. `--help` lists every option. The default is dark theme at desktop (1280 px) and phone (390 px at 2x, so 780 px wide images). `--theme both|light`, `--widths desktop|phone`, `--crop <px>` for the top part only, `--hidpi` to capture the desktop width at 2x instead of 1x.
- Pass the planned About text and topics, so the page shows what visitors will see. `--ci-standin` draws a workflow badge as "passing", because the real badge is a broken image until the first CI run. Tell the owner that this badge is simulated.
- Put `--out` outside the repository, or in an ignored folder, unless you are making README images on purpose.
- The tool writes PNG files and `index.html`, a scrollable gallery of them. It also prints `note` lines. **Read every note.** A note means the image is not a fair preview (stylesheet not loaded, broken image) or something will look different on GitHub (a page wider than the window, a table visitors must scroll sideways on a phone, mermaid, math, front matter, fonts).
- **Look at the images yourself before showing them**: open the phone images too, including the seams between parts. Check that nothing is cut off at the right edge, badges are readable, images load, and alerts and tables look right. Then send the owner the gallery or the images.
- Limits to state when you show them: mermaid diagrams, math, maps and 3D models appear as source, because github.com draws them in the browser. The live CI badge, the social preview card, real star and fork counts, and the exact Languages bar appear only after the push. The repository page frame follows measurements of github.com taken on 2026-12-12, signed out; the file view's frame is a simplified sketch. Fonts match visitors on Windows (Segoe UI is served); on macOS they should (the system font), but the preview has not been run there.
- After a push (even to a private repository), `gh api repos/<owner>/<name>/readme -H "Accept: application/vnd.github.html"` returns GitHub's final README HTML. Use it to confirm the images, alerts and credit line arrived.

Details and gotchas: `references/github-rendering.md` (what GitHub does to Markdown) and `references/browser-capture.md` (headless capture problems and fixes).

## Job 2: Prepare for the first public push

Work through `references/prepublish-checklist.md` in order. Ask the owner the decisions it lists in **one** message, with your proposed defaults. If nobody can answer (an unattended run), go on with stated assumptions: the noreply identity, the private terms you used. Put them at the top of your report. The mechanical parts:

```bash
node <scripts>/scan.mjs <repo> --config <private patterns file outside the repo> --expect-author "login <login@users.noreply.github.com>"
node <scripts>/links.mjs <repo>
node <scripts>/rehearse.mjs <repo> --run "npm test" [--run "..."]
node <scripts>/fresh-repo.mjs <old folder> <new folder> --name <login> --email <login>@users.noreply.github.com --bundle <backup.bundle>
```

- `scan.mjs` checks every file `git add -A` would publish, plus every commit message and identity, annotated tag messages and taggers, and files that earlier commits contained (they are published with the history). `--strict` makes warnings fail too; preflight uses it. `--text-file` checks other published text, such as release notes. It looks for secrets, AI credits, home-folder paths, personal emails, a `claude.md` file, shell scripts without the exec bit, PNG metadata, build leftovers and large files. Put the owner's private terms (name, email, machine name, home folder, real addresses or data) in a JSON file **outside** the repository. `assets/private-scan.example.json` shows the format, including `allow` rules for files where the owner's name belongs (LICENSE, the README credit line). A finding inside `inline code` in Markdown is not counted as an AI credit, because the text is being discussed. An inline `butler-scan: allow <rule>` marker must name the rule and never allows a secret.
- `links.mjs` checks relative links and `#anchors` the way GitHub resolves them: case-sensitive paths, root-relative links, and targets that `.gitignore` would leave out.
- `rehearse.mjs` clones the committed state with LF endings and runs the CI steps. It judges each command by its exit code only. `--show-output` prints what each printed, which you need for the docs truth pass. Afterwards git must show no changes, `.sh` files must be 100755, and no file may be stored with CRLF. Commit first.
- `fresh-repo.mjs` starts a clean history when the old one holds private data or AI trailers. It leaves the old folder untouched as the archive.
- Then do the parts no script can: the docs truth pass (run every command the docs show, in a scratch copy with `HOME`/`USERPROFILE` redirected), status honesty, community files, About text, topics, social image and release notes. All of it is in the checklist. `references/presentation.md` has README layout patterns that worked.
- Keep the pace honest: run independent checks (rehearsals on each OS, the preview render) in parallel, give one time estimate with what it depends on, and do not end a turn just to wait for an optional review.
- Finish with one commit (message from a file, `git commit -F <file>`), one annotated tag, and a preview of the committed state for the owner to approve. `scripts/release-prep.mjs <release-prep.json>` does that local part in one run: it renders the README images and slides, commits, re-renders the images that show the commit and folds them in, tags, runs the installer, and then runs the strict scan, link check, fresh-clone rehearsal, installed-copy comparison and (first release) publish preflight side by side. It never amends a pushed commit or moves a published tag, and it pushes nothing. The config format is in `--help`; `assets/release-prep.example.json` is a template.

## Job 3: Publish (only after the owner approves in chat)

1. Copy `assets/publish.example.json` to a folder **outside** the repository and fill it in: slug, tag, About text, topics, identity, the CI commands as `checks`, executables, release assets, notes file, and the private scan config. `repo`, `notesFile` and `scanConfig` are relative to the config file. `executables` and `assets` are relative to the repository. `checks` run in the repository through `pwsh` (publish.ps1) or `bash` (publish.sh).
2. Run preflight. It changes nothing on GitHub (local checks, the config's check commands and read-only `gh` calls) and lists every failure at once: `pwsh -File <scripts>/publish.ps1 -Config <file> -Stage preflight` (or `bash <scripts>/publish.sh --config <file> --stage preflight`). Fix every failure.
3. Show the owner the preview and the preflight result, and ask one question: approve publishing `<owner>/<name>`?
4. On a clear yes for that repository, run `-Stage all -Approve <owner>/<name>` (bash: `--stage all --approve <owner>/<name>`). It creates the repository **private**, pushes, waits for CI, and makes it public only when CI passes. Then it applies the settings, publishes the release and reads everything back. Every stage that changes GitHub refuses to run unless the git remote `origin` is missing or is `github.com/<owner>/<name>`, so a cloned project's upstream is never pushed to; `public` also refuses unless CI passed on HEAD.
5. If CI fails while the repository is private: fix the problem, amend the single commit (`git commit --amend -F <file>`), then run `-Stage repush` (it re-runs preflight before the force push) and `-Stage ci`. After a green run, run `-Stage public`, `-Stage release` and `-Stage verify`. The repository stays private until CI is green.
6. Tell the owner the manual step GitHub has no API for: upload the social preview image (1280 x 640) under Settings > General > Social preview.

Do not hide a failing stage behind `| tail` or `| Out-Null`: chain stages on their exit codes. Later releases of a public repository never amend or force-push: prepare them with `release-prep.mjs` (a new commit and tag), then, with the owner's approval, push `main`, wait for CI, push the tag and create the release; see `references/gh-recipes.md`. Commands, flags and recovery: `references/gh-recipes.md`.

Status (2026-12-12): every GitHub stage of the project-specific script this pipeline came from ran live once: private push, CI wait, public, settings, release and verify. The generalised scripts here: preflight run, signed in, on test repositories and on github-butler itself; the approval, origin and tag guards tested offline against a local remote. Their GitHub stages have not yet been run live, and `repush` has never been run.

## Job 4: Announce (a LinkedIn post and carousel)

Read `references/announce.md` first. Then:

1. Draft `post.txt` in the owner's voice, in plain text: the problem, what it is, what it does, honest limits, the link. Use only true claims, include no AI credit, and add a real figure only if the owner agrees to share it.
2. Write a slide spec: copy `assets/social-example.json` next to the images and edit it (the format is in `scripts/social.mjs --help`). Use the project's brand colours if it has them, and real preview images from `preview.mjs --crop 1500`.
3. `node <scripts>/social.mjs slides <spec.json> --out <folder>` writes the 1080 x 1350 slides and `carousel.pdf`.
4. `node <scripts>/social.mjs preview --post <folder>/post.txt --slides <folder> --out <folder>/preview --name "Owner Name" --headline "Their LinkedIn headline"` draws the post in a stand-in feed: folded, expanded and phone. Both commands print a `note` (and exit 1) when slide text overlaps or a slide number is missing; fix it and run again.
5. Look at every image, then send them to the owner. The owner posts it: never post for them or sign in to LinkedIn. The link works only once the repository is public.

## Reference files (read when needed)

| File | Read it when |
|---|---|
| `references/github-rendering.md` | a preview looks wrong, or you need to know what GitHub does to Markdown, badges, images or anchors |
| `references/browser-capture.md` | the browser fails, a phone image is the wrong width or cut off, fonts look wrong, images are huge |
| `references/prepublish-checklist.md` | preparing any repository for its first public push (Job 2) |
| `references/gh-recipes.md` | creating, configuring, releasing or verifying with `gh`; recovering a failed run |
| `references/presentation.md` | writing or restyling a README, images, About text, topics or release notes |
| `references/announce.md` | writing a LinkedIn post or carousel for a repository (Job 4) |

Facts in the reference files are marked **verified** (run on 2026-12-12) or **doc** (from documentation or reading, not run); unmarked lines are instructions.
