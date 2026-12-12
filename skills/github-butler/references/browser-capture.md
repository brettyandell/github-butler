# Capturing pages with a headless browser (gotchas and fixes)

Marks: **verified** = run on 2026-12-12 on Windows 10 with Chrome and Node 24. **doc** = read, not run. `preview.mjs` already does everything marked "fix"; this file explains why, for when something still goes wrong.

## Phone width

- **verified** `--window-size=390,...` is not honoured below about 500 px on Windows. The page lays out wider and the screenshot is cropped, so a "phone" capture is silently wrong: a banner is cut off and text runs off the right edge.
  Fix: drive the browser over the DevTools protocol and call `Emulation.setDeviceMetricsOverride { width: 390, height: 844, deviceScaleFactor: 2, mobile: true }`.
- **verified** Check the result twice. First, the PNG header width must be 780 (390 x 2). Second, `document.documentElement.scrollWidth` must equal 390. The first proves the image size, the second proves nothing overflowed. `preview.mjs` prints a note naming the wide elements when the second fails.

## Talking to the browser without dependencies

- **verified** `--remote-debugging-pipe` with Node `spawn(browser, args, { stdio: ['ignore','ignore','ignore','pipe','pipe'] })` works on Windows. Write requests to fd 3 and read replies from fd 4. Messages are JSON, each ended by a NUL byte. No port and no npm package are needed.
- **verified** Flags: `--headless=new --disable-gpu --hide-scrollbars --no-first-run --no-default-browser-check --force-color-profile=srgb`, plus a fresh `--user-data-dir` in the temp folder.
- Close it with `Browser.close`, then kill only the process you started if it is still running. Remove the profile folder afterwards (retry: the browser can hold a file for a moment). Never stop browsers you did not start.
- **doc** Chrome refuses to start as root without `--no-sandbox` (containers, some CI images). `preview.mjs` adds it only on Linux when running as root or when `GITHUB_BUTLER_NO_SANDBOX=1`.
- **doc** Snap-packaged Chromium on Ubuntu may not be able to write a profile in `/tmp`. If it fails to start, point `BROWSER_PATH` at a non-snap Chrome.

## Browser discovery

`BROWSER_PATH` or `CHROME_PATH` win. Otherwise:
- Windows: `%PROGRAMFILES%`, `%PROGRAMFILES(X86)%` and `%LOCALAPPDATA%`, each with `Google\Chrome\Application\chrome.exe`, `Chromium\Application\chrome.exe` and `Microsoft\Edge\Application\msedge.exe`. **verified** for Chrome under Program Files.
- macOS: `/Applications/<Google Chrome|Chromium|Microsoft Edge|Google Chrome Canary>.app/Contents/MacOS/...`, also under `~/Applications`. **doc**, not run.
- Linux: `google-chrome`, `google-chrome-stable`, `chromium`, `chromium-browser`, `microsoft-edge(-stable)` on `PATH`, then `/snap/bin/chromium` and `/opt/google/chrome/chrome`. **doc**, not run.
Only files count. An earlier version accepted a folder of the same name and failed later.

## Fonts

- **verified** Bold "Segoe UI" rendered as a wrong, very heavy face in headless Chrome on Windows. Segoe UI has no 500 weight, so anything set at 500 falls back to regular.
  Fix: serve `segoeui.ttf` (400), `segoeuii.ttf` (italic), `seguisb.ttf` (600) and `segoeuib.ttf` (700) from the Windows font folder through the local server, and map them with `@font-face` under a private family name.
- **verified** `file://` font URLs do not load from an `http://` page. Serve fonts from the same loopback server.
- **doc** On macOS `-apple-system` gives San Francisco, which is what Mac visitors see. On Linux neither font exists, so the preview's line breaks can differ from what most visitors see. The tool prints this as a note.

## Waiting and checking

- **verified** Wait for the page's own route, `document.readyState === 'complete'` and every `img.complete`. Then await `document.fonts.ready` and each image's `decode()` before capturing. List images with `naturalWidth === 0` as broken.
- **verified** Check that the stylesheet loaded: the `<link>` has a `.sheet` and `.markdown-body` has a computed line height other than `normal`. Without the network, the page is unstyled and the image is not a fair preview.

## Size

- **verified** One captured image cannot be much taller than about 16,000 real pixels. `preview.mjs` splits a long page into equal parts of at most 8,000 real pixels by default (`--max-pixels`, up to 16,000). 8,000 because the chat shrinks images taller than that (reported 2026-12-12), which makes text unreadable when the images are shown to the owner. A long README at phone width comes out as several parts. Look at the seams.
- `captureScreenshot` with `captureBeyondViewport: true` and a `clip` in CSS pixels, `scale: 1`; the device scale factor makes the PNG 2x.

## Where else this applies

- **verified** A general-purpose build-screenshot harness tried first could not force dark mode and left Edge running. Use `Emulation.setEmulatedMedia { features: [{ name: 'prefers-color-scheme', value: 'dark' }] }` over the protocol instead.
- The same capture approach works for any web page in a repository: HTML demos, report viewers, docs sites. Use desktop at 1280 or 1440 px, and phone at 390 x 844 at 2x.
