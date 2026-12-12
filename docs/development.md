# Development

## Layout

```text
skills/github-butler/
  SKILL.md                      what the agent reads first: rules, the four jobs, when to open each reference
  references/                   facts loaded on demand, each marked verified or doc and dated
  scripts/preview.mjs           GitHub rendering + page stand-in + headless capture + gallery
  scripts/scan.mjs              privacy, secrets, AI-credit, naming and hygiene scan
  scripts/links.mjs             relative links and anchors as GitHub resolves them
  scripts/rehearse.mjs          fresh-clone CI rehearsal
  scripts/fresh-repo.mjs        clean history in a new folder
  scripts/release-prep.mjs      images, commit, tag, installer and every check for a release, in one run
  scripts/publish.ps1|.sh       the one-approval publish pipeline
  scripts/social.mjs            LinkedIn carousel slides, PDF and feed preview
  assets/                       config templates
tests/                          node:test suites (offline by default)
docs/                           guides (start with install.md)
docs/images/                    README and guide images
docs/social/                    the announcement slide spec
.github/assets/                 the brand kit: banner, social preview, icons, theme tokens (see its README.md)
install.ps1, install.sh         copy skills/github-butler into an agent's skills folder
.claude-plugin/                 Claude Code plugin and marketplace manifests
```

All scripts are plain Node.js 18+ ES modules with no dependencies. Each exports its pure functions for the tests, and does its work only when started directly.

## Tests

```bash
npm test
```

They run offline: no GitHub calls, no browser. The publish tests run `gh` signed out (an empty `GH_CONFIG_DIR` and no tokens), so preflight's read-only `gh` calls fail locally. Two live tests are opt-in: GitHub's heading ids for the anchor fixture, and a full preview whose phone image must be exactly 780 px. They need `gh` signed in, a browser and the network:

```bash
GITHUB_BUTLER_LIVE=1 npm test
```

```powershell
$env:GITHUB_BUTLER_LIVE = '1'; npm test; Remove-Item Env:GITHUB_BUTLER_LIVE
```

The suite also scans this repository and checks its links, so a private path or a broken link fails the tests.

## Re-measuring GitHub's page

The repository page stand-in in `preview.mjs` (`repoPage`) follows measurements taken on 2026-12-12 from a public repository, signed out, at 1280 and 390 px. They are listed in `references/github-rendering.md`. GitHub changes its page from time to time. To re-measure:
1. Open a public repository signed out (a private window) at 1280 x 900 and at 390 x 844, in dark theme.
2. In the developer console, read the boxes and computed styles of the header, the title row, the file table rows and cells, the README tab row and article, the About heading, description and topic tags, and the sidebar column.
3. Update `repoPage`'s CSS and the numbers and date in `references/github-rendering.md`, then preview a repository and compare the two side by side.

## Release checklist

Steps 1 to 4 and 7 to 9 run in one command with [`release-prep.mjs`](../skills/github-butler/scripts/release-prep.mjs) (see [Publish: later releases](publish.md#later-releases)); the steps below are what it does, for doing them by hand.

1. `npm test` passes, and `GITHUB_BUTLER_LIVE=1 npm test` passes on a machine with `gh` and a browser.
2. `node skills/github-butler/scripts/scan.mjs . --config <private patterns outside the repo> --strict` reports no errors or warnings (the publish preflight uses `--strict` too).
3. `node skills/github-butler/scripts/links.mjs .` reports nothing broken.
4. If the preview or the page frame changed, regenerate the README images in one call (one gallery):
   `node skills/github-butler/scripts/preview.mjs . README.md docs/preview.md --slug brettyandell/github-butler --out <temp> --crop 1500 --ci-standin --about "..." --topics agent-skills,claude-skills,claude-code,github,readme,preview,open-source,release-automation`. Make the desktop image again with `--widths desktop --crop 1010`, so it stops at the end of the file list.
   Copy `README-repo-desktop.png`, `README-repo-phone.png` and `docs-preview-phone.png` into `docs/images` as `repo-desktop.png`, `repo-phone.png` and `file-phone.png`, and look at them.
   The `guide-*.png` terminal pictures are real runs on made-up sample projects, with home folders replaced by `C:\Users\you` or `/home/you`. Re-capture any whose command output changed, and check each new PNG for private paths and metadata chunks (`scan.mjs` flags the chunks).
5. Bump `version` in `package.json`, `.claude-plugin/plugin.json` and the `metadata` of `SKILL.md`, and `VERSION` in `preview.mjs`. Add a dated `CHANGELOG.md` entry no earlier than the changes it lists.
6. Update the status lists (`docs/README.md#tested-where`, `docs/publish.md`, `docs/install.md`, `README.md` Limits) to what was actually run.
7. Commit with a message file (`git commit -F <file>`), authored with the owner's noreply identity and no AI trailer. Tag with `git tag -a vX.Y.Z -m "..."`.
8. `node skills/github-butler/scripts/rehearse.mjs . --run "npm test"` passes.
9. Reinstall locally (`install.ps1` / `install.sh`) and run one preview from the installed copy.
