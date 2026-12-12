# Contributing

Thank you for helping. Small, focused changes are easiest to review.

1. Open an issue first for anything larger than a fix, so we can agree on the approach.
2. Keep the scripts dependency-free (Node.js 18+ built-ins only) and keep them working on Windows, macOS and Linux.
3. Add or update a test in `tests/` for every behaviour change, and run `npm test`.
4. Run `node skills/github-butler/scripts/scan.mjs .` and `node skills/github-butler/scripts/links.mjs .` before opening the pull request.
5. For docs changes, preview the pages you changed at phone width (`preview.mjs . docs/<page>.md --widths phone,desktop`). Keep tables to two or three short columns. Images need alt text, sample data must be labelled as sample, and no real home folder paths or personal details may appear in text or pictures.
6. When you add a fact to `skills/github-butler/references/`, mark it **verified** (you ran it; say on what and when) or **doc** (you read it).
7. If the preview no longer matches github.com, open a "Preview differs from GitHub" issue with images, or update the measurements as described in [docs/development.md](docs/development.md).

By contributing you agree that your contribution is licensed under the MIT license of this project.
