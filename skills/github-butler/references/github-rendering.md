# How GitHub renders a repository (facts for the preview)

Marks: **verified** = run or measured on 2026-12-12 (Windows 10, Node 24, Chrome, gh 2.93). **doc** = from GitHub's documentation or reading, not run here. GitHub changes its pages; re-measure when a preview and the real page disagree.

## Contents
- Rendering Markdown through the API
- What GitHub does to Markdown HTML
- Heading anchors
- Badges and images
- The repository home page (measured)
- What the preview cannot show

## Rendering Markdown through the API

- **verified** `gh api -X POST markdown -F text=@file.md -f mode=markdown -f context=owner/name` returns GitHub's HTML for a Markdown document. Write the endpoint as `markdown`, without a leading slash: Git Bash on Windows rewrites `/markdown` into `C:/Program Files/Git/markdown` and gh answers "invalid API endpoint".
- **verified** Neither mode alone equals a file on github.com:
  - `mode=markdown` matches files: single line breaks stay inside the paragraph, headings get anchors. But alerts (`> [!NOTE]`) come back as plain blockquotes and task items as literal `[ ]`.
  - `mode=gfm` renders alerts and task boxes, but turns every single line break into `<br>`, links `@mentions` and `#123`, and drops heading anchors. That is how comments render, not files.
  - So `preview.mjs` renders in `markdown` mode, then converts alert blockquotes and task items itself. It takes the alert title markup (icon SVG plus word) from one `gfm` call with all five alert types, so the titles match the site.
- **verified** After a push (private repositories too), `gh api repos/<owner>/<name>/readme -H "Accept: application/vnd.github.html"` returns the final README HTML as the site renders it. Use it to confirm what arrived: count `<img`, `markdown-alert-title`, `<details`.
- **doc** The REST endpoint needs no login, but `gh api` uses the signed-in account, so the text is sent under that login. Say so before previewing unpublished text.

## What GitHub does to Markdown HTML

- **verified** Relative `src` and `href` stay as written in the API output. The preview serves the repository over loopback and sets `<base href>` to the file's folder so they resolve. On github.com they resolve against the branch.
- **verified** Every image is wrapped in a link to itself. `align`, `width` and `height` attributes survive. `<details>` and `<summary>` work.
- **doc** `style` and `class` attributes, `<script>`, `<style>`, `<iframe>` and event handlers are removed. Layout must use `align`, `width`, tables and `<br>`, not CSS.
- **verified** The styles come from `github-markdown-css` 5.8.1, an open-source copy of GitHub's Markdown stylesheet (`github-markdown-dark.min.css` / `-light.min.css` on cdnjs, class `markdown-body`). It is not GitHub's own file. GitHub's own CSS has hashed names that change.
- **doc** `#gh-dark-mode-only` / `#gh-light-mode-only` at the end of an image URL shows that image in one theme only; `<picture>` with `prefers-color-scheme` sources also works. The preview hides the other theme's images.
- **doc** GitHub shows the first README it finds in `.github/`, then the top folder, then `docs/`.
- **doc** A leading `/` in a relative link resolves from the repository root.

## Heading anchors

- **verified** GitHub's ids follow the github-slugger rule. Take the heading's visible text (Markdown and HTML removed, trimmed), lower-case it, and delete every character that is not a letter, mark, number, underscore, hyphen or space. Then spaces become hyphens. Nothing collapses: `C++ / C# & .NET` gives `c--c--net`, and an emoji between words leaves a double hyphen. Repeats get `-1`, `-2`, and that count is shared with headings whose text is already `hello-world`. Checked against `api.github.com` with an 18-heading fixture (`tests/scan-links.test.mjs`); `links.mjs` uses this rule.
- **verified** Headings in fenced code are not headings. Setext headings (`===`, `---`) get ids too. `<a name="x">` or `id="x"` also works as a link target.
- **doc** Paths on GitHub are case-sensitive. A link that works on Windows or macOS can 404 on GitHub; `links.mjs` checks the exact case.

## Badges and images

- **verified** A workflow status badge (`https://github.com/<o>/<r>/actions/workflows/ci.yml/badge.svg`) is a broken image until the repository exists and the workflow has run. Afterwards it returns HTTP 200 and the word "passing". The preview either notes it or, with `--ci-standin`, draws a labelled stand-in.
- **verified** Shields.io picks white text for any badge colour below its brightness cut-off. Bright cyan `#00D9FF` got white text and was unreadable; a darker shade of the same hue (`#007A8F`) fixed it. Check badge contrast in the render.
- **verified** Release asset URLs `https://github.com/<o>/<r>/releases/latest/download/<file>` returned HTTP 200 straight after the release was published.
- **doc** Social preview image: 1280 x 640 px (at least 640 x 320), under 1 MB, uploaded by hand under Settings > General > Social preview. There is no API or `gh` command for it.

## The repository home page (measured)

**verified** on a public repository page, signed out, dark theme, 2026-12-12. Signed-out is what the public sees.

Desktop (1280 px window, 15 px scrollbar):
- A black site header, 68 px. Then the repository header on `#010409` with `owner / name` (14 px) and the tab row (48 px: Code, Issues, Pull requests, Actions, Projects, Security, Insights).
- Title row 69 px: 24 px avatar box, name 20 px semibold, a "Public" pill, and Notifications / Fork / Star buttons on the right.
- Columns: main from x=32, then a 16 px gap, then a 320 px sidebar with 24 px side padding (272 px content).
- File list: a bordered box with a latest-commit bar on top. Rows are 40.5 px; the name, commit message and age columns are about 355 / 397 / 136 px.
- README box: a 48 px tab row (README, Code of conduct, Contributing, License, Security), then the article with 32 px padding at 16 px / 24 px text.
- Sidebar: About heading 16 px semibold, description 16 px / 24 px, website link, topic pills. Pills are 12 px semibold, 0 12 px padding, about 25 px tall, `rgba(56,139,253,0.1)` behind `#4493f8`. Then the Readme / license / Activity links and the star, watching and fork counts, then Releases, Packages and Languages.
- Font stack: `"Mona Sans VF", -apple-system, BlinkMacSystemFont, "Segoe UI", "Noto Sans", Helvetica, Arial, sans-serif`. No web font for Mona Sans was loaded on the repository page, so visitors see their system font: Segoe UI on Windows, San Francisco on macOS.

Phone (390 px):
- Header, `owner / name`, tabs (Code, Issues, More), then the name row and a row of buttons.
- **About comes before the file list.** It shows the description, website, topics, the links and the counts, after a divider.
- Then the branch button and green Code button, and the file list as a rounded box with 16 px margins. Rows are 40 px and show only the name and age.
- The README box runs edge to edge with a 6 px radius and 32 px padding. Its tab row shows README and More.

Light theme: **doc** only. The frame uses GitHub's Primer light colours (`#ffffff` canvas, `#f6f8fa` insets, `#d1d9e0` borders, `#0969da` links) and the same sizes. The light page, including its signed-out header, was not measured.

The file view (`--page file`): only the Markdown inside it is faithful. Its frame (a path row and a Preview / Code / Blame bar) is a simplified sketch and was not measured.

The preview's frame follows these numbers. Commit times show "now"; counts show 0. The Languages bar is estimated from file extensions, leaving out `docs/`, vendored and minified files; GitHub Linguist decides the real one.

## What the preview cannot show

- Mermaid, GeoJSON/TopoJSON maps, STL models and math (MathJax): github.com draws them in the browser, and the API returns source or code. The preview prints a note for each.
- The live CI badge before the first run, the social preview card, real counts, contributors and the exact Languages bar.
- The signed-in header, which differs from the signed-out one the preview draws.
- Fonts on Linux: neither Segoe UI nor San Francisco is available, so line breaks can differ.
