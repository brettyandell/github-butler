# Announce: a LinkedIn post and carousel

`social.mjs` makes the images for announcing a repository, and shows how the post will look in the feed before you post it. The agent drafts the text in your voice; you edit and post it. The rules it follows are in [`references/announce.md`](../skills/github-butler/references/announce.md).

<p align="center">
<img src="images/guide-announce-cover.png" width="280" alt="Slide 1 of github-butler's own carousel, 1080 x 1350, dark brown: the label 'Open source · Agent skill', the title 'See your repo on GitHub before you push it.', a sentence under it, and the butler mascot holding a tray, with the footer 'github-butler · github.com/brettyandell/github-butler' and '1 / 5'.">
&nbsp;
<img src="images/guide-announce-steps.png" width="280" alt="Slide 4 of the same carousel, a steps layout: the title 'Nothing goes public until you say yes.' over six rows: Preflight, Private push, CI has to pass, Public + settings, Release, Verify, each with a short detail.">
</p>
<p align="center"><sub>Two slides from github-butler's own carousel, made with <code>social.mjs</code> from <a href="social/github-butler.json"><code>docs/social/github-butler.json</code></a>: a <code>hero</code> slide and a <code>steps</code> slide.</sub></p>

## 1. The slides

Copy [`assets/social-example.json`](../skills/github-butler/assets/social-example.json) next to your images, edit it, then:

```bash
node <skill>/scripts/social.mjs slides my-post/slides.json --out my-post
```

It writes one 1080 x 1350 PNG per slide, named `<number>-<name>.png` (`1-cover.png`, `2-preview.png` ...), and `carousel.pdf` with one slide per page. `--no-pdf` skips the PDF. LinkedIn shows an uploaded PDF as a document carousel, and several images as a grid (from LinkedIn's help; not tested here).

**Spec fields** (image paths are relative to the spec file):
- **`footer`:** the line at the bottom of every slide, for example `my-project · github.com/owner/my-project`. The text before the first ` · ` (space, middle dot, space) is bold.
- **`theme`:** `background`, `panel`, `border`, `heading`, `text`, `muted`, `accent`, `label`, `stripes` (a list of colours, or empty), and the `sans` and `mono` font stacks. These are raw CSS values (colours and font stacks), not escaped text. Leave `theme` out for a neutral dark look.
- **`slides[].name`:** sets the PNG file name.
- **`slides[].layout`:** `hero` (a big image at the bottom), `screens` (desktop and phone images), `code` (a terminal panel), `steps` (a list of steps) or `cta` (image, URL, credit).
- **`label`, `title`, `sub`:** the small label, the headline, and one or two sentences under it. `*text*` in a title is drawn in the accent colour. Everything else is plain text.
- **`image`, `images`, `imageWidth`:** image paths and the image width.
- **`code`, `codeNote`:** the terminal text, and a small note under it, for example "Sample output on a made-up project."
- **`steps`:** `[["Title", "detail"], ...]`.
- **`url`, `credit`:** for `cta` slides.

**How much text fits:** about 2 title lines, 2 to 3 lines under it, at most about 10 code lines, and at most about 6 steps. When text overlaps or runs into the footer, `social.mjs` prints a note and exits with code 1. Shorten the text and run it again.

[`docs/social/github-butler.json`](social/github-butler.json) is the real spec behind github-butler's own carousel.

## 2. The feed preview

```bash
node <skill>/scripts/social.mjs preview --post my-post/post.txt --slides my-post \
  --out my-post/preview --name "Your Name" --headline "Your headline"
```

It writes three images:
- **`feed-desktop.png`:** the post as people first see it: the first lines, "…more", and the first slide.
- **`expanded-desktop.png`:** the whole text.
- **`feed-phone.png`:** the phone view, 780 px wide (390 px at 2x).

The text and the slide are real. The card, the buttons and the fold are a stand-in that approximates LinkedIn's feed as of 2026-12-12; they were not measured against LinkedIn. Every image says so at the top. The stand-in folds the text after about 3 lines. LinkedIn's real fold point was not measured and may differ.

It prints a note and exits with code 1 when something looks wrong, for example when the post is over 3,000 characters (LinkedIn's limit for a post, from its help; not tested here). Unknown options are refused.

## 3. Before you post

- Look at every slide and preview image.
- Post only after the repository is public, or the link is a 404.
- A link in the post body may reach fewer people; you can put it in the first comment instead.
- You post it yourself. The agent never posts or signs in for you.

Nothing is sent anywhere: the slides and previews are built and captured locally with Chrome, Chromium or Edge. Tested on Windows only. On macOS and Linux, the offline tests run in CI after the first push, and rendering has not been run.
