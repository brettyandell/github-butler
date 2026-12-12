# Pre-publish checklist (first public push)

Marks: **verified** = done on a real repository on 2026-12-12 and it worked or caught a real problem. **doc** = from documentation, not run. Work top to bottom; later steps assume earlier ones.

## 0. Ask the owner, once, with defaults

One message, proposed defaults filled in, so the owner can answer "yes" or change one line:
- the GitHub owner and repository name (`owner/name`), and where the repository lives locally;
- the product's exact spelling everywhere (for example `my-tool`, never `MyTool`);
- the credit wording ("Created by <Name>"), and where it goes (README foot, LICENSE, installers, manifests);
- the license (MIT unless they say otherwise);
- the images: dark only, light only or both; and third-party logos and brands: real (licensing risk) or invented;
- the About text (one sentence, at most 350 characters), up to 20 topics, a website, the social image;
- whether to start a clean history (step 1).

Decisions the owner makes override this list. Write them down where every later step can see them.

## 1. History

- **verified** If the working folder's history holds private data, AI co-author trailers or a different identity, do not push it. Run `fresh-repo.mjs <old> <new> --name <login> --email <login>@users.noreply.github.com --bundle <backup>`. It copies what `git add -A` would publish into a new folder, starts `main` with a repo-local identity and `core.autocrlf false`, and leaves the old folder as the archive.
- Otherwise check the existing history with `scan.mjs` (it reads every commit message and identity).

## 2. Identity and commits

- **verified** Use the owner's GitHub noreply address, `<login>@users.noreply.github.com`, set with `git config user.name` / `user.email` **in the repository**. A machine may have no global identity, and the global one may be a personal email.
- **verified** Write commit messages to a file and commit with `git commit -F <file>`. Quoting through nested shells breaks, and PowerShell's `git commit -F -` with a here-string fails.
- **verified** No `Co-Authored-By` trailer, no "Generated with" line. Some agent environments add one by default; the owner's rule wins. Check with `git log -1 --format='%an <%ae> | %cn <%ce>%n%B'`.
- One commit and one annotated tag (`git tag -a vX.Y.Z -m "..."`) for a first release is the cleanest start. The tag must point at HEAD.

## 3. Line endings and the exec bit

- **verified** `.gitattributes`: `* text=auto eol=lf`, `*.ps1 text eol=crlf`, and `binary` for images and zips. With plain `* text=auto`, dotfiles and `LICENSE` checked out with CRLF on Windows. Generated files that CI compares must be LF, or a Linux runner sees a diff.
- **verified** Windows checkouts usually have `core.filemode=false`, so a plain `git add` stores shell scripts as 100644 and they are not executable after cloning. Use `git add --chmod=+x install.sh`, and check it with `git ls-files -s install.sh` (expect `100755`).

## 4. .gitignore

- **verified** It must cover everything the docs tell people to create in the project folder (a real data file, a generated report, an output folder). Otherwise `git add -A` commits a user's real data. Add OS and editor leftovers too: `.DS_Store`, `Thumbs.db`, `desktop.ini`, `*.bak`, `*.swp`, `.vscode/`, `.idea/`, root `*.zip`, `node_modules/`, `dist/`.
- Check with `git check-ignore -v <path>`, and with `git status --porcelain` after running every documented command.

## 5. Scan everything that will be published

`node <scripts>/scan.mjs <repo> --config <private.json outside the repo> --expect-author "<login> <<login>@users.noreply.github.com>"`

The private patterns file holds the owner's name, email, machine name, home-folder name, addresses and any real data the project was built with. Copy the format from `assets/private-scan.example.json`. **verified** lessons:
- Make the machine or user-folder name pattern **case-sensitive**. A folder name made of ordinary words false-positives on prose in lower case.
- Search reference docs for **digits and prices** from the owner's real use, not only for names and places. A real "saved $X over Y days" figure was found in a reference file.
- AI credit includes wording, not only trailers. A phrase like "where the skill was built" about an AI tool reads as a build credit. Neutral "works with <assistant>" is fine.
- Third-party logos, photos and brand names in screenshots: use invented brands unless the owner decides otherwise. Real logos next to invented data misrepresent real companies.
- PNG files: keep only image chunks. Text, time and EXIF chunks can hold names and paths.
- No file named `claude.md` in any folder.
- File names without spaces (they break unquoted commands and some links).

## 6. Docs truth pass

- **verified** Run every command the docs show, in a scratch copy with `HOME` / `USERPROFILE` redirected to a temp folder. Keep all test paths under one scratch folder and never use `..` in them: a reviewer's `C:\nope\..\x` created folders at a drive root. Problems this found on a real repository:
  - a quoted `"~/..."` path is not expanded by bash, so the installer installed into a literal `~` folder. Docs must ask for a full absolute path;
  - unquoted `<folder>` placeholders break on spaces;
  - a bare `install.ps1` is blocked by the default execution policy. Document `powershell -ExecutionPolicy Bypass -File .\install.ps1`;
  - a PowerShell installer without `[CmdletBinding()]` silently ignored `--help` and unknown options, then installed to the default folder and replaced the existing copy;
  - a bash installer treated a misspelt target name as a folder and installed into `./copliot`;
  - installers that remove the destination must refuse when source and destination overlap;
  - a "check it works" prompt that ran a generator wrote files into the installed skill, because it gave no output folder.
- **verified** Make CI run the installers, not just `bash -n`: on Linux `HOME="$RUNNER_TEMP/home" bash ./install.sh all`, on Windows `./install.ps1 -Destination "$env:RUNNER_TEMP\skills"`.
- Re-run the docs-against-files check after any rename. Docs listed files that no longer existed.
- CHANGELOG dates must not be earlier than the content they describe.

## 7. Status honesty

- **verified** Label every platform or route Tested / Loads / Installed only / Untested, with the date the docs were read. Never write "Yes" for a route that was never run, and keep every status table consistent with its guide page. A table said "Yes" where the guide said it could not browse.

## 8. Links

`node <scripts>/links.mjs <repo>`: missing files, case mismatches, ignored targets, links outside the repository, bad anchors. **verified** 0 broken before the push.

## 9. CI rehearsal in a fresh clone

**verified** A trial commit lets you rehearse, run preflight and preview the commit message, tag and Releases box before the real commit. Make it in a scratch copy: `fresh-repo.mjs <repo> <scratch>/trial --name ... --email ...`, then commit and tag there.

`node <scripts>/rehearse.mjs <repo> --run "<each CI step>"` clones with `core.autocrlf=false`, runs the steps, then checks there is no diff and no stray file. It also checks that scripts are 100755 and that no text file is stored with CRLF. Commit first; only the commit is rehearsed.
- **verified** For a Linux leg on Windows, WSL works, with these catches:
  - `wsl -d Ubuntu -- bash -lc 'node -v'` printed "node: command not found" when Node came from nvm. Source it first: `. "$HOME/.nvm/nvm.sh"`.
  - Clone sources on `/mnt/c` need `git -c safe.directory='*' clone ...`.
  - From Git Bash, set `MSYS_NO_PATHCONV=1`, or `/mnt/c/...` becomes `C:/Program Files/Git/mnt/c/...`.
- Node versions you cannot run locally are covered by the CI run on the private repository, which is why the publish pipeline pushes private first.

## 10. Community files and presentation

- `README.md`, `LICENSE` (the owner's name), `CHANGELOG.md`, `CONTRIBUTING.md`, `.github/SECURITY.md`, issue templates, and a lowercase `.github/pull_request_template.md`.
- A `docs/` folder with an index, one guide per platform or job, and a development page with a release checklist.
- Layout patterns that worked are in `references/presentation.md`.
- **verified** Measure the centring of banners and social images (ink gaps left/right and top/bottom) instead of trusting the eye.
- **verified** Build release zips from tracked files or an allow-list, never from "everything in the folder": a builder picked up `Thumbs.db`, `.bak` files and working outputs. Make them deterministic (fixed timestamps, sorted names) so two builds are byte-identical.
- Hostile-input check for anything that turns data into HTML (**verified**, one minute). Put `</script><script>`, `<img onerror=...>` and `<!--` into every free-text field, build, and grep the output for raw break-outs.

## 11. Preview, then one approval

- Preview the committed state (`preview.mjs`, with the planned About text and topics, and `--ci-standin` if there is a workflow badge). Look at every image, send the gallery to the owner, and state what is a stand-in.
- Run publish preflight (`publish.ps1 -Stage preflight` / `publish.sh --stage preflight`).
- **verified** When the gates that protect the owner are in place (private push plus CI), run the remaining independent checks in parallel: the commit, the Windows and Linux rehearsals and the preview render. Do not end a turn just to wait for an optional review. Give one time estimate and say what it depends on. The owner pushed back when an estimate kept moving.
- **verified** Two independent fresh-context reviews after the code is stable caught real problems the author missed (17 and 7): one for docs truth, one for publishing safety. Give them the repository, not your conclusions.
- Ask one question: approve publishing `<owner>/<name>`? Approval for one repository does not cover another.

## Order of generated things

Generator code, then tests, demos, viewers, images, and the release snapshot last. A change to a generator restarts that chain. **verified** Do the scan and link check after the images, because images are published files too.
