# Presenting a repository (patterns that worked)

Marks: **verified** = used on a published repository on 2026-12-12 and accepted by its owner. **doc** = advice from documentation or reading. These are defaults; the owner's own decisions win.

## README layout

**verified**, top to bottom:
1. A centred banner image: `<p align="center"><img src="..." width="830" alt="..."></p>`. Do not repeat the name as an H1 under it.
2. A one-sentence pitch.
3. A badge row: CI, license, release, any platform badges. Check badge text contrast in the render.
4. A row of jump links to the main sections.
5. A hero image that shows the result.
6. Sections in this order: Why, Install, a per-platform table, What you get, How it works, Privacy and limits, Development.
7. At the foot, one small centred credit line, then the license line:
   `<p align="center"><sub>Created by <a href="https://github.com/<login>">Name</a></sub></p>` and `MIT © <year> Name`.

## Images

- **verified** Pick one theme for the repository's images if the owner asks (this owner chose dark only). Say in one plain line if the product itself supports both.
- **verified** Use single-subject images (one card, one screen) rather than collages.
- **verified** For side-by-side images, use `width` attributes inside the 830 px README column: two at 400, three at 262. Put a line break between the `<img>` tags so they stack on a phone.
- **verified** Alt text says what is shown and that the data is sample data. Avoid exact prices or counts that will go stale.
- **verified** Use invented brands and logos in sample screenshots unless the owner chooses real ones (licensing, and real logos next to invented data misrepresent real companies).
- **verified** Measure the centring of banner and social-image ink (pixel gaps left/right, top/bottom); do not trust the eye.
- **doc** Social preview: 1280 x 640, readable at small sizes, with the name and one line.

## Docs and community files

- **verified** `docs/` with an index page, one guide per platform or job, a page on how results are presented if the product has several outputs, and a development page with a release checklist.
- **verified** `.github/`: issue templates, a lowercase `pull_request_template.md`, `SECURITY.md`, and a brand-assets folder with a README about the artwork and its license.
- **verified** A copy-paste install prompt for agents (install, check, update, remove) helps users of other assistants.

## About box, topics, release notes

- About: one sentence that says what it is and for whom, at most 350 characters (**doc**). Put the details in the README, not the About text.
- Topics: up to 20, lowercase with hyphens (**doc**). Mix what it is (`agent-skills`, `cli`), the domain (`travel`) and the tools it fits (`claude-code`).
- Release notes: what it does, how to install, what is new, known limits, and the credit line as the last line. No AI credit.

## Working with the owner

- **verified** The owner rejected a hand-built "approximate" mock of the GitHub page and asked for a 1:1 simulation; the API-rendered preview was accepted. Show GitHub's own rendering early, and label anything drawn.
- **verified** Ask for decisions in one batch with defaults (logos, theme, credit wording, local folder). The owner then needs to approve once: preview plus one question.
- **verified** When the owner asks to go faster, run independent checks in parallel, and use the private repository plus CI as the safety net, instead of skipping checks.
