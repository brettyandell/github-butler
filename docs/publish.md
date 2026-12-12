# Publish: one approval, private first

`publish.ps1` (PowerShell 7) and `publish.sh` (bash 3.2 or later) do the same thing. They take a project that has passed the preparation checks and publish it to GitHub in stages. The repository becomes public only after CI passes on GitHub.

<p align="center"><img src="images/guide-publish-pipeline.svg" width="520" alt="The publish pipeline, top to bottom: 1 Preflight (read-only: scan, links, tests, identity, gh login), 2 Private (approval: create the repo private and push), 3 CI gate (waits for CI on the pushed commit), 4 Public (approval: checks CI again, then About and topics), 5 Release (approval: push the tag, publish the release), 6 Verify (read-only: read back what is live). If CI fails, the repository stays private; you fix, amend the commit and run repush, which needs approval and runs preflight again, then CI is checked again."></p>

> [!IMPORTANT]
> Every stage that changes GitHub refuses to run unless it gets `-Approve owner/name` (`--approve owner/name` in bash), and the name must match the config exactly. An agent passes it only after you have approved publishing **that** repository in chat. Approval for one repository is not approval for another.

## The guards

- **Approval:** `private`, `public`, `release`, `repush` and `all` need `-Approve owner/name`. `preflight`, `ci` and `verify` change nothing and run without it.
- **The remote:** the stages that push also stop unless the `origin` remote is missing or points to `github.com/<owner/name>`. A project cloned from someone else's repository cannot be pushed back there by mistake. Preflight reports a wrong `origin` too.
- **Names:** the tag and branch names are checked before anything runs. A name that starts with `-` or that git would not accept is refused.
- **CI:** `public` checks again that every workflow run on HEAD passed, even when it is run on its own.

## 1. Write the config

Copy [`assets/publish.example.json`](../skills/github-butler/assets/publish.example.json) to a folder **outside** the repository and fill it in. Relative paths in `repo`, `notesFile` and `scanConfig` are resolved from the config's folder. Paths in `assets` and `executables` are relative to the repository.

- **`repo`:** the project folder.
- **`slug`:** `owner/name` on GitHub.
- **`branch`:** default `main`.
- **`tag`, `title`, `notesFile`, `assets`:** the release: an annotated tag on HEAD, its title (default `<name> <tag>`), a Markdown notes file, and files to attach. Without `notesFile`, GitHub generates the notes. Leave `tag` empty for no release.
- **`about`, `website`, `topics`:** the About box. At most 350 characters, and up to 20 topics of lowercase letters, numbers and hyphens.
- **`identity`:** `{ "name", "email" }` that every commit must be authored and committed by.
- **`expectCommits`:** how many commits there should be. Default 1; 0 skips the check.
- **`executables`:** files that must be 100755 in git.
- **`checks`:** commands preflight runs in the repository, usually your CI steps. `publish.ps1` runs them with `pwsh -Command`, `publish.sh` with `bash -c`. Afterwards the tree must still be clean.
- **`scanConfig`:** your private scan patterns file, outside the repository.
- **`labels`:** `{ "name", "color", "description" }` to create or update.
- **`settings`:** `issues`, `wiki`, `projects`, `discussions` (true or false), `deleteBranchOnMerge`, `privateVulnerabilityReporting`.
- **`socialPreview`:** the image file to remind you to upload by hand.

## 2. Run preflight

```powershell
pwsh -File <skill>\scripts\publish.ps1 -Config C:\path\to\publish.json -Stage preflight
```

```bash
bash <skill>/scripts/publish.sh --config /path/to/publish.json --stage preflight
```

Preflight changes nothing on GitHub. Its only network use is read-only `gh` calls. It checks:
- the branch, a clean tree, the commit count, the tag on HEAD, and the identity of every commit;
- the `origin` remote, if there is one;
- the exec bits;
- `scan.mjs --strict` with your private patterns (warnings fail too), and `links.mjs`;
- your `checks` commands, and a clean tree after them;
- the release assets and notes, and the About and topic limits;
- that `gh` is signed in, as whom, and with the `workflow` scope if there are workflows;
- that the repository is not already public.

<p align="center"><img src="images/guide-preflight-pass.png" width="620" alt="Terminal: publish.ps1 -Stage preflight on a clean made-up sample project. The scan finds 0 errors and 0 warnings, the link check finds 0 broken links, npm test passes, the repository does not exist on GitHub yet, and the run ends with 'Preflight passed.' and exit code 0."></p>
<p align="center"><sub>A real run on Windows 10, signed in to gh, on a made-up sample project that does not exist on GitHub.</sub></p>

It runs every check, then lists all the failures together, so one run shows everything to fix:

<p align="center"><img src="images/guide-preflight-fail.png" width="620" alt="Terminal: publish.ps1 -Stage preflight on the made-up sample project with planted problems. FAIL lines for a missing tag, a commit by the wrong identity, install.sh not executable, the scan and the broken links, then 'PREFLIGHT FAILED (5)' with the five failures listed again, and exit code 1."></p>
<p align="center"><sub>A real run on Windows 10, signed in to gh, on the sample project with planted problems. Two blocks of repeated scan and link lines were cut, marked […].</sub></p>

## 3. Ask, then run everything

The agent shows you the preview and the preflight result, and asks one question: approve publishing `owner/name`? On a clear yes:

```powershell
pwsh -File <skill>\scripts\publish.ps1 -Config C:\path\to\publish.json -Stage all -Approve owner/name
```

```bash
bash <skill>/scripts/publish.sh --config /path/to/publish.json --stage all --approve owner/name
```

The stages, in order:
1. **`preflight`:** the checks above.
2. **`private`:** creates the repository **private** with `gh repo create` (or reuses an existing private one), adds `origin` if it is missing, and pushes the branch.
3. **`ci`:** finds the workflow run for the pushed commit and waits for it. A failure stops here, and the repository stays private. With no workflows, there is nothing to wait for.
4. **`public`:** checks that CI passed on HEAD, changes visibility to public, then applies the description, website, topics, features, labels and private vulnerability reporting. GitHub can report "Repository has been locked" for a short time after the visibility change, so these calls retry for about two minutes.
5. **`release`:** pushes the tag and creates the release with the notes and assets.
6. **`verify`:** reads back the visibility, settings, topics, license, commits, contributors, the release, and GitHub's rendered README.

Each stage can also be run on its own, to resume. `bash publish.sh --help` prints this list; for `publish.ps1`, read the comment at the top of the file.

## 4. If CI fails while private

1. Fix the problem locally and check it with `rehearse.mjs`.
2. Amend the single commit: `git commit --amend -F <message file>`.
3. Run `-Stage repush -Approve owner/name`. It refuses unless the repository is still private. It moves the tag to the new commit, keeping its message. Then it runs the whole preflight again, so an amended commit cannot skip the checks. Only then does it push, with `--force-with-lease`.
4. Run `-Stage ci`. Once it is green, run `-Stage public`, `-Stage release` and `-Stage verify`.

## 5. The manual step

GitHub has no API for the social preview image. Upload it by hand under **Settings > General > Social preview** (1280 x 640 px recommended). Set `socialPreview` in the config, and `verify` reminds you which file to upload. This repository's own is [`.github/assets/github-butler-social-preview.png`](../.github/assets/github-butler-social-preview.png).

## Later releases

Once the repository is public, never amend or force-push. Bump the version and the CHANGELOG, then prepare the release locally in one run:

```bash
node <skill>/scripts/release-prep.mjs /path/outside/the/repo/release-prep.json
```

It renders the README images and slides, makes a **new** commit from your message file, re-renders the images that show the commit and folds them into it, tags, runs the installer, and checks everything side by side: strict scan, links, a fresh-clone rehearsal, the installed copy, and publish preflight for a first release. It refuses to amend a pushed commit or move a published tag, and pushes nothing; `--dry-run` shows the plan. Copy [`assets/release-prep.example.json`](../skills/github-butler/assets/release-prep.example.json) to start.

Then, with the owner's approval: push `main`, wait for CI, push the tag and create the release. The exact commands are in [`references/gh-recipes.md`](../skills/github-butler/references/gh-recipes.md#later-releases-the-repository-is-already-public). The publish scripts cover the first release only.

## What has run live

Status on 2026-12-12:
- **The project-specific script these were generalised from:** the private, ci, public, release and verify stages ran live once on a real repository: private push, CI wait (about 45 s), public, settings, labels, vulnerability reporting, release, verify. Label creation needed a retry after "Repository has been locked".
- **`publish.ps1` / `publish.sh` here:** preflight run, signed in, on test repositories and on this repository (it passed). The approval and `origin` guards were tested offline. **The GitHub stages have not run live yet.**
- **`repush`:** **never run.**
