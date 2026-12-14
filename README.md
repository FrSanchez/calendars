# Calendar Builder

A proof-of-concept web app that builds printable photo calendars as PDF. Pages are 11 x 8.5 in (landscape), meant to be
printed double-sided and bound as a wall calendar: picture on top, month on the bottom.

## Quick start
```bash
npm install
npx playwright install chromium    # once. Or set CHROMIUM_PATH to an existing Chromium
npm run dev                        # http://localhost:3000
```
Production style uses `npm run build && npm start`. Run `npm run typecheck && npm test` to verify changes. Set
`CHROMIUM_PATH` if you want to use an existing browser executable and `PORT` to change the local listen port.

Open a draft, choose the year, format, margins and holidays, and add up to twelve photos, one per month. The browser saves
the draft, original photos and fit settings in IndexedDB. **Preview pages** opens the full calendar with a diagonal
**PREVIEW** watermark on each month grid. **GENERATE** sends the settings and selected photos together and downloads
the print-ready PDF. Drafts belong to the browser profile and frontend origin. They survive reloads and server restarts.

To bring over a draft from the previous version, choose **Import saved calendars** and select the old `data/calendars`
folder (or the corresponding folder under your former `DATA_DIR`). The browser reads it locally, keeps the original
folder intact, and skips duplicates. Import works with folder selection in browsers such as Chromium.

## What the PDF contains (26 pages)
| Page | Content |
|---|---|
| 1 | Cover: calendar name and year |
| 2, 4, 6 ... 24 | Picture of the month (January is page 2), placed with the selected fit and pan settings, preserving aspect ratio |
| 3, 5, 7 ... 25 | The month: a grid filling the page, 7 columns, one square per day, holidays in the cells |
| 26 | Blank (for now) |

Margins: 0.25 in by default (home printers) or none (edge to edge). Months without a photo print a blank picture page.

### Fitting and panning a picture
Each picture has its own placement, set from the **Adjust** button (or by clicking the picture) in the editor. The aspect
ratio is always kept. The picture is placed inside the margins, and the choices are:
- **Whole picture** (default): nothing is cut off; borders appear where the picture does not fill the page.
- **Match page width**: as wide as the page. A tall picture is cropped, and you drag it up or down to choose the part.
- **Match page height**: as tall as the page. A wide picture is cropped, and you drag it left or right.

The Adjust dialog shows the part that will not print faded. Arrow keys also move the picture. Pictures that are cropped
carry a "Cropped" tag in the grid. Replacing a picture resets it to "Whole picture", centered.

Printing tip: choose double-sided printing and test with a few pages first. The flip direction that keeps the back
of each sheet upright when pages turn like a notepad depends on your printer's driver.

## Formats
A format is a JSON file in `formats/`: font family and files, font sizes (pt), title/weekday/row heights (in),
column widths, number of rows (auto or always 6), language, week start, position of the day number, colors, and the
holiday sets on by default. Included: **Classic** (serif, Sunday start, numbers top left) and **Modern** (sans-serif,
Monday start, numbers top right, narrower weekend columns). Adding a file adds a format; no code changes needed.

Holidays are chosen per calendar: **US federal holidays** and **Catholic holy days of obligation (US)**, labeled in the cell as
"Holy Day of Obligation". Rules used: Jan 1, Aug 15 and Nov 1 are not obligatory on a Saturday or Monday; Dec 8 is not on
a Sunday; Ascension stays on Thursday. Dioceses vary, so check yours.

## Run the frontend and API separately

The default localhost command serves both. For a standalone API, use `API_ONLY=1 npm start` after building, or mount
the Express app returned by `createApiApp()` from `src/app.ts` in your HTTP adapter. Include `formats/`, `fonts/`,
the compiled `dist/` tree, the production dependencies and a compatible Chromium in the backend package.

For a separate frontend, publish the contents of `public/` to a static HTTPS host and publish the bundled `fonts/`
at `fonts/` alongside `index.html`. Set the `calendar-api` meta tag in `index.html` to the full API base URL,
including `/api`, and set `FRONTEND_ORIGIN` on the backend to the exact frontend origin with no trailing slash.
The browser fetches the format catalog on startup and can reuse a cached catalog if the API is temporarily unavailable.

The local Express adapter accepts full-resolution multipart batches. For Lambda, standard synchronous invocation
budgets 6 MB each for the request and the response, and a full photo calendar can exceed either limit.
For full-size jobs, the deployment needs a transport such as direct-to-S3 uploads and PDF downloads, with the render
request carrying object references. Start photo transfers when the user clicks Generate. [AWS Lambda quotas](https://docs.aws.amazon.com/lambda/latest/dg/gettingstarted-limits.html)

## REST API

The contract is in `openapi.yaml`.

```
GET  /api/health     Liveness
GET  /api/catalog    Format definitions and default format ID
POST /api/generate   Multipart settings and optional month1–month12 files. Returns a PDF.
```

Send a text field named `settings` containing JSON and a JPEG or PNG file named `month1` through `month12` for
each filled slot. `settings.photos` is an optional map of placement values keyed by month number. For example,
`{"year":2027,"formatId":"modern","photos":{"1":{"fit":"width","panY":1}}}` uses the supplied `month1` image
and keeps the bottom visible when it is cropped.

A separate program can build a whole calendar using the same endpoint.

```bash
node scripts/generate-example.mjs --year 2027 --format modern --images ./photos --holidays us-federal,catholic-obligation --out my.pdf
```

## How it works

The browser and Chromium share the same native JavaScript templates, calendar math, holiday rules and picture
placement in `public/shared/`. For a final PDF, Express validates images by content (JPEG or PNG, up to 25 MiB each).
Sharp applies EXIF orientation and downsizes them to at most 3300 × 2550 px without enlarging them. The server writes
an intermediate `calendar.html` and the processed photos in a unique work directory, prints the HTML with Chromium,
then removes the directory. Set `RENDER_TMP_DIR` to choose an existing scratch location or `RENDER_ARTIFACTS_DIR`
to retain successful intermediate HTML and processed photos locally for inspection.

### The pdf-lib renderer

`src/pdf/drawPdf.ts` draws the same 26 pages straight into a PDF with pdf-lib, with no browser. It reuses the shared
layout, calendar math, holiday rules, locale and picture placement, and the same format JSON and bundled fonts. It is what the
AWS Lambda will run. A JPEG is embedded as is (no decoding), and a calendar with twelve full-size photos is drawn in
about half a second. Chromium stays as the local reference: `npm run compare` renders sample calendars both ways into
a folder so the pages can be compared. The two differ by about a pixel (text kerning, fractional column widths).
Fonts must be static files; Modern uses `DMSans-Regular.ttf` and `DMSans-SemiBold.ttf`, generated from the variable font
at weights 400 and 600 and optical size 14.

## Decisions

- AWS hosting uses SST v3 (`sst.config.ts`) in the same repo: `StaticSite` (private S3 + CloudFront) for `public/` + `fonts/`, `ApiGatewayV2` HTTP API with a Cognito JWT authorizer, `CognitoUserPool` with Google federation (PKCE from the browser, ID token for API Gateway `aud` matching and `cognito:groups`), and `Bucket` with 1-day `uploads/` and 30-day `pdfs/` lifecycle expiration.
- Access during beta is gated by a Cognito `approved` group (403 until added, then sign out/in to refresh claims).
- Browser-side canvas downscaling (<= 3300 x 2550 px, EXIF rotation, white background flatten, JPEG) + S3 presigned POST uploads keep Lambda free of `sharp` and avoid API Gateway/Lambda 6 MB / 10 MB payload limits.
- pdf-lib draws the PDF for serverless hosting (no browser to ship); HTML/CSS and Playwright remain for local use and as the visual reference.
- HTML/CSS and Playwright produce the PDF. The browser uses the same templates with local photo URLs and preview watermark styling.
- IndexedDB keeps drafts and photos with the frontend. One multipart request carries the photos, placement and style for each PDF render. This keeps render jobs independent.
- Optional artifact retention preserves the intermediate HTML and processed photos for local inspection.
- Express binds to 127.0.0.1 for local use. The optional CORS origin setting allows a separately hosted frontend to read API responses.
- A PNG without transparency becomes a JPEG for print. PNGs with transparency stay PNG.
- The default year is the current year, advancing to the next year in December.

## Record of the conversation
The project was defined in a conversation; this is what was agreed.

**Initial brief.** A proof-of-concept web app that builds calendars as a printable PDF with 11 x 8.5 in pages; a picture
on even pages and the month on odd pages; the month fills the page with a square per day, 7 columns. Pre-configured formats
(font, sizes, column and row sizes, language, number position, data to include: US holidays or none), start with one simple
format. 12 picture placeholders, one picture per page, centered at the largest size that fits (other layouts later). Format
and pictures editable at any time. A GENERATE button at top and bottom. TypeScript backend, native JavaScript frontend, all
communication over well-defined REST interfaces so a separate program can generate a calendar. Suggestions welcome on how to
assemble it (an intermediate `.tex` with links to images, or `.md` with pandoc). Before work: show assumptions and open
questions and a full plan; after agreement write `AGENTS.md`, `README.md` (documenting the conversation) and `plan.md`
(todo list kept current, ideas for the future).

**Assistant's proposal.** Assumptions, eight open questions, a comparison of rendering options, and a six-phase plan,
recommending HTML/CSS to PDF with Playwright.

**Answers and decisions.**
1. Page order: booklet style, double-sided. Page 1 cover; pages 2-3 January (picture, then calendar); 4-5 February; and so on; last page blank for now.
2. Year: chosen by the user; default is the current year, but next year in December; a scroll control to jump to any year.
3. Print: double-sided so it can be bound as a wall calendar (picture on top, month below); binding is up to the user.
4. Margins: optional; 0.25 in by default for home printers, or none.
5. Images: JPEG and PNG, limit 25 MB, downscaled to a print-appropriate resolution.
6. Persistence: drafts survive a server restart; opening the page lists previous calendars to modify, delete, or start a new one.
7. Holidays: US federal plus Catholic holy days of obligation (labeled); both optional.
8. Runs entirely on the local machine.
9. Agreed on HTML/CSS with Playwright. Told the assistant to start building.

**Follow-up 1: fit and pan.** Reported that a tall picture showed only its top part sized to the full page width, while
pictures wider than 4:3 fit with borders top and bottom. Asked, for oversize pictures, to choose how to resize (by width or
by height, aspect ratio always kept) and to pan: a tall picture sized by width can be moved up or down to the part of
interest, or sized by height with borders left and right. Also asked that code changes be delivered as only the changed files.
The tall-picture symptom could not be reproduced (the whole picture showed with side borders), so placement was made
explicit and computed rather than left to CSS; then the per-picture fit and pan feature was added.

**Build notes.** Implemented all phases in `plan.md`. Verified by unit tests, API tests, real PDF generation (26 pages,
792 x 612 pt), visual inspection of rendered pages, and driving the UI with a browser. Not verified: physical printing.

**Follow-up 2 & 3: AWS SST hosting, Cognito + Google auth, and S3 direct-transfer flow.** Added `sst.config.ts` (us-east-1, `calendar-builder-beta` Cognito domain, Google IdP with `GoogleClientId`/`GoogleClientSecret` SST secrets, `approved` group, HTTP API v2 with JWT authorizer, S3 bucket with 1-day/30-day lifecycle and CORS, `StaticSite` writing `config.json`), `src/lambda/` handlers (`catalog`, `uploads`, `generate` with `drawPdf`), browser PKCE auth (`public/auth.js`), browser canvas image prep (`public/imagePrep.js`), and `docs/google-oauth.md`. Shopify checkout/webhook entitlement is deferred until after beta. Not verified in sandbox: live `sst deploy` and live AWS Cognito/S3 calls.
