# Changelog

## 1.1.1 - 2026-12-12

- `social.mjs`: the URL on a `cta` slide was drawn small and in the wrong font, because a font stack with double quotes was put inside a `style="..."` attribute and ended it early. Font stacks now go only into the stylesheet, and a test checks that no style attribute contains one.

## 1.1.0 - 2026-12-12

- `release-prep.mjs`: the local part of a release in one command. It renders the README images and slides, commits, re-renders the images that show the commit and folds them into the same commit, tags, runs post-commit commands such as the installer, then runs the strict scan, link check, fresh-clone rehearsal, folder comparisons and (for a first release) publish preflight side by side. It refuses to amend a pushed commit or move a published tag, and pushes nothing.

## 1.0.0 - 2026-12-12

First release.

- `preview.mjs`: renders Markdown with GitHub's own renderer (file mode, with alerts and task boxes added as github.com draws them). It places the result in a stand-in of the repository home page or the file view, measured against github.com on 2026-12-12, and captures desktop (1280 px) and phone (390 px at 2x) images in dark or light. It writes an `index.html` gallery, splits long pages, can crop, draws a labelled CI-badge stand-in, and prints notes for anything that will look different on GitHub. Browser discovery covers Windows, macOS and Linux; only Windows has been run.
- `scan.mjs`: scan of everything a first push would publish, and the commit history, for secrets, AI credits, home-folder paths, emails, identities, `claude.md` files, exec bits, leftovers, PNG metadata, large files and the owner's private patterns.
- `links.mjs`: relative link and anchor check with GitHub's heading-id rule (checked against GitHub's output), exact letter case, and ignored targets.
- `rehearse.mjs`: fresh-clone CI rehearsal with LF endings, clean-tree, exec-bit and CRLF checks.
- `fresh-repo.mjs`: a clean history in a new folder, with a backup bundle of the old one.
- `publish.ps1` / `publish.sh`: the one-approval pipeline (preflight, private push, CI gate, public and settings, release, verify, and a repush recovery stage), guarded by an approval argument that must match the repository. The GitHub stages have not yet been run live in this generalised form.
- Reference files with the knowledge behind all of it, each fact marked verified or from documentation.
- `social.mjs` and Job 4, Announce: a LinkedIn post in the owner's voice, a branded 1080 x 1350 carousel (PNGs and a PDF) rendered from a JSON spec, and a stand-in feed preview at desktop and phone width. `docs/social/github-butler.json` is a worked example.
- Brand kit in `.github/assets` (banner, social preview, icons, avatar, wordmarks, stripes, theme tokens; see its README), used for the README banner and badges and the preview gallery's theme.
- Installers for Claude Code, `~/.agents`, Gemini CLI, Antigravity, GitHub Copilot or any absolute folder. They refuse unknown options and targets.
