# Announcing a repository (LinkedIn post and carousel)

Marks: **verified** = done on 2026-12-12 while drafting and rendering posts for two repositories (one already public, one being prepared); neither had been posted yet, so nothing here is about how a post performed. **doc** = from LinkedIn's help pages or common knowledge, not measured. LinkedIn changes its feed; treat the numbers as approximate.

## Contents
- The post text
- The slides
- The feed preview
- Before posting

## The post text

- **verified** Write it in the owner's voice, in plain text. LinkedIn does not render Markdown, so `**bold**`, `#` headings and backticks show as literal characters. Use blank lines between paragraphs and plain `-` or `1.` lists.
- **doc** The feed shows about 3 lines, or roughly the first 210 characters on desktop and 150 on a phone, then "…more" (`social.mjs preview` folds the same way). Put the problem in those lines: what went wrong, or what took too long, in the owner's own terms.
- **verified** A shape the owner accepted: the problem → "So I built something to do that part for me." → what it is in one line → what it does (a short numbered list) → "A few things I cared about" (two or three honest points) → free and open source, what was tested and what was not, with an invitation to report → the link → one closing line naming who it is for.
- **verified** Only write what is true. If a platform was not tested, say so. A real figure from the owner's own use is strongest, but put it in only when the owner agrees to share it. Ask, and leave it out by default.
- **verified** No AI credit. The owner built and publishes it; naming an assistant as something the project works with is fine.
- **doc** Posts are limited to 3,000 characters. `social.mjs preview` warns above that.
- **doc** Posts with a link in the body may be shown to fewer people. Some put the link in the first comment and end the post with "Link in the first comment". Offer it as a choice; it is the owner's call.
- **verified** Post only after the repository is public, or the link is a 404.

## The slides

`node <scripts>/social.mjs slides <spec.json> --out <folder>` renders each slide as a 1080 x 1350 PNG and writes `carousel.pdf` with one slide per page.
- **doc** 1080 x 1350 (4:5) takes the most height in the feed. A PDF uploads as a document post that people swipe through; several images upload as a grid instead (from LinkedIn's help; not tested here).
- Text limits per slide: about 2 title lines, 2 to 3 sub lines, at most about 10 code lines or 6 steps. `social.mjs slides` prints a note when text runs into the picture or the footer.
- **verified** Five slides covered it: a cover that says what it is in one line, one slide per job or feature, and a last slide with the link and the credit.
- **verified** Use the project's own brand when there is one (`theme` in the spec): colours, two font stacks, and stripe colours if the brand has them. Without a theme, slides use a neutral GitHub-dark look.
- **verified** Real screenshots beat drawings. The `screens` layout takes a desktop and a phone image. Preview images from `preview.mjs` (`--crop 1500`) fit well.
- **verified** Any output shown on a slide that is not from a real run is labelled as sample output (`codeNote`).
- Layouts: `hero` (big image at the bottom), `screens` (desktop + phone), `code` (a terminal panel; lines starting with ERROR, FAIL, CASE, MISSING or ANCHOR are highlighted), `steps` (a list of steps with coloured markers), `cta` (an image, the URL and a credit line). In titles, `*text*` is drawn in the accent colour.
- A template: `assets/social-example.json`. A complete real one: `docs/social/github-butler.json` in the github-butler repository.

## The feed preview

`node <scripts>/social.mjs preview --post <post.txt> --slides <folder> --out <folder> --name "Full Name" --headline "text"` draws a stand-in of a feed post around the real text and the first slide:
- `feed-desktop.png`: the folded text with "…more", as people first see it;
- `expanded-desktop.png`: the whole text;
- `feed-phone.png`: the phone view, 780 px wide.

The text and slide are real; the card, buttons and fold point are drawn and approximate. Say so when you show it.

## Before posting

1. Look at every slide and every preview image yourself: cut-off text, a broken image, a claim that is not true, sample data that is not labelled.
2. Send the owner the preview images, the PNGs, `carousel.pdf` and `post.txt`.
3. The owner posts it. An agent never posts on the owner's behalf, and never signs in to LinkedIn.
