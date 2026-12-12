# Preview: see the repository as GitHub will show it

`preview.mjs` makes images of a repository's GitHub pages before anything is pushed. It renders each Markdown file with GitHub's own Markdown renderer and places the result in a stand-in of the page GitHub draws around it. Then it captures the page with a headless browser at desktop and phone widths.

You usually just ask the agent: *"Preview how this repo will look on GitHub."* This page shows what it runs.

## Run it

```bash
node <skill>/scripts/preview.mjs <repo folder> [file.md ...] --out <empty folder outside the repo>
```

`<skill>` is the installed skill folder, for example `~/.claude/skills/github-butler`. In a clone of this repository it is `skills/github-butler`.

Examples:

```bash
# The home page, dark and light, with the planned About box
node <skill>/scripts/preview.mjs ~/code/my-tool --out /tmp/my-tool-preview \
  --theme both --ci-standin \
  --about "Converts X to Y in one command." --topics cli,converter

# Two docs pages, phone only
node <skill>/scripts/preview.mjs ~/code/my-tool docs/install.md CHANGELOG.md \
  --widths phone --out /tmp/my-tool-docs
```

## Options

- **File names:** the Markdown files to preview, relative to the repository. With none, the README GitHub would pick: `.github/`, then the top folder, then `docs/`.
- **`--slug owner/name`:** the repository on GitHub. Default: taken from the `origin` remote, else `owner/<folder name>`.
- **`--out <folder>`:** where the images and `index.html` go. Default: a new folder in the system temp folder.
- **`--theme dark|light|both`:** default `dark`.
- **`--widths desktop,phone`:** desktop is 1280 px wide at 1x. Phone is 390 x 844 at 2x, so phone images are 780 px wide. Default: both.
- **`--page auto|file|repo`:** `repo` draws the repository home page around the file; `file` draws the file view. `auto` (default): `repo` for the README, `file` for the rest.
- **`--about "text"`, `--website <url>`, `--topics a,b`:** what the About box shows. Use the values you plan to set.
- **`--ci-standin`:** draws workflow status badges as "passing". The real badge is a broken image until the first workflow run.
- **`--crop <px>`:** captures only the top part, in CSS pixels. Use it for README pictures.
- **`--hidpi`:** captures the desktop width at 2x **instead of** 1x (2560 px wide, named `...-desktop@2x.png`).
- **`--max-pixels <n>`:** splits long pages into parts no taller than this many real pixels. Default 8000, because chat apps shrink taller images; at most 16000.
- **`--keep-html`:** keeps each generated page beside its image.
- **`--no-gallery`:** skips `index.html`.
- **`--json`:** prints a JSON summary as the last line.

Environment: `BROWSER_PATH` (or `CHROME_PATH`) picks the browser. `GITHUB_BUTLER_NO_SANDBOX=1` lets Chrome start as root on Linux.

Exit code: 0 when every image was made, 1 when a capture failed or no browser was found, 2 for bad usage or a missing file.

## What it prints

<p align="center"><img src="images/guide-preview-output.png" width="620" alt="Terminal: preview.mjs on a made-up sample project. Four 'ok' lines name the images and their sizes. Three lines say what is GitHub's output, what is a copied stylesheet and what is a stand-in. Six 'note' lines follow: the fonts, a mermaid block, the license label, the estimated Languages bar, a CI badge that cannot load yet, and a code block wider than a phone. Last, the paths of the gallery and the images."></p>
<p align="center"><sub>A real run on Windows 10 on a made-up sample project (sample-owner/my-tool). Paths are shown under C:\Users\you.</sub></p>

- An `ok` line for each image, with its size.
- Three fidelity lines: what is GitHub's own output, what is a copy, and what is a stand-in.
- `note` lines: things to check or fix. See [Read the notes](#read-the-notes).
- The gallery and image paths.

## The gallery

Each run writes `index.html`: one scrollable page with every image of that run, its size, the notes and the fidelity statement. It uses relative paths and no external files, so the folder can be zipped or sent as it is.

<p align="center"><img src="images/guide-preview-gallery.png" width="620" alt="The gallery page index.html for the made-up sample project, dark brown theme: the title sample-owner/my-tool, a panel with the three fidelity lines, the list of notes, then the first image: the repository page at desktop width with the file list, the About box and the start of the README, where the CI badge shows as a broken image."></p>
<p align="center"><sub>The top of the gallery for the same sample run. The broken CI badge is the one the last note warns about.</sub></p>

Name every file you want in one call, for example `preview.mjs <repo> README.md docs/install.md CHANGELOG.md --slug owner/name --out <folder>`. The README gets the repository page and the others the file view. A second run into the same folder replaces the gallery; its PNG files stay.

Image names: `README-repo-desktop.png`, `README-repo-phone.png`, `docs-install-phone.png` and so on. With `--theme both` they end in `-dark` or `-light`. Long pages come out as `-part1of3.png` and so on; on the phone, each part repeats the last 40 px of the one before, so nothing is lost at a seam.

## Read the notes

- **`the page is N px wide in a 390 px window (...)`:** something is wider than a phone, usually an image without `width` or a long word or URL. On GitHub it scrolls sideways or is cut off. Fix the Markdown.
- **`N tables or code blocks are wider than the screen`:** visitors on a phone have to scroll them sideways. Use fewer columns, shorter cells or shorter lines.
- **`image did not load: <src>`:** a broken relative path, an ignored file, or a remote image that is not public yet.
- **`the Markdown stylesheet did not load`:** no network to cdnjs. The image is unstyled; do not show it.
- **`the workflow status badge did not load` / `stand-in`:** expected before the first push. Use `--ci-standin` and say the badge is simulated.
- **`mermaid` / `math` / `map or 3D`:** github.com draws these; the preview shows the source. Check them after pushing to a private repository.
- **`has YAML front matter`:** github.com shows front matter as a table. The preview draws that table itself.
- **`fonts: ...`:** which font the image uses, and whether visitors see the same one.
- **`the license label ... is a guess` / `not recognised`:** the About box's license comes from the LICENSE text. GitHub compares the whole file, so a shortened or edited license shows as "View license".
- **`the output folder is inside the repository and not ignored`:** the images would be published. Move `--out`, or ignore it, unless they are meant for the README.

## Check the images yourself

Open them before you show anyone, phone images especially, including the seams between parts. Look for:
- text or images cut off at the right edge;
- badge text you cannot read, or an image that did not load;
- alerts, task lists, tables and `<details>` blocks;
- the credit line at the foot.

## What is GitHub's and what is a stand-in

- **GitHub's own output:** the Markdown HTML. It comes from `api.github.com/markdown` in `markdown` mode, the mode GitHub uses for files. Two additions are made the way github.com draws files: alert boxes (titles and icons taken from GitHub's own `gfm` output) and task checkboxes.
- **A copy of GitHub's styles:** github-markdown-css 5.8.1.
- **A stand-in:** the header, file list, About box, tabs, counts, Releases and Languages. They are drawn from the local repository and laid out to measurements of a signed-out github.com repository page taken on 2026-12-12. Counts are 0 and times say "now". The file list shows folders first, then files, each sorted in code-point order (upper case before lower case). The Languages bar is an estimate. The file view's frame (path row, Preview / Code / Blame bar) is a simplified sketch that was not measured. Each image carries a banner saying so.

After a push, even to a private repository, compare against GitHub's final README HTML:

```bash
gh api repos/<owner>/<name>/readme -H "Accept: application/vnd.github.html"
```

## What is sent where

The text of each previewed Markdown file goes to `api.github.com` under your `gh` login. The browser loads the stylesheet from cdnjs.cloudflare.com, plus the remote images and badges your Markdown links to. The repository's published files are served to the browser on `127.0.0.1` only. Ignored files and the `.git` folder are never served.

## Limits

- Mermaid, math, maps and 3D models appear as source.
- Not shown before the push: the live CI badge, the social preview card, real counts and contributors, GitHub's exact Languages bar, and the signed-in header.
- Fonts match visitors on Windows (Segoe UI is served from the Windows font folder). On macOS they should match (the system font), but this has not been run. On Linux the browser falls back to another face.
- Run on Windows 10 only; see the [status list](README.md#tested-where).
