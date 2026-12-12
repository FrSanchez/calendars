# AGENTS.md

Guidance for AI agents and developers working on Calendar Builder. Read this first, then `plan.md` (todo list and
ideas) and `README.md` (how to run it, and the record of the conversation that defined the project).

## What this is
A local web app that builds printable photo calendars as PDF: 11 x 8.5 in landscape pages, picture page then month
page, for double-sided printing. Drafts and previews run in the browser. A separate program can generate the same PDF through the REST API.

## Stack and constraints (decided with the owner, do not change without asking)
- Backend: TypeScript on Node 20+ (ESM, `NodeNext`), Express 5, multer, sharp. Drafts are saved locally in the browser using IndexedDB. Render requests use temporary files.
- Frontend: native JavaScript, HTML and CSS in `public/`. **No framework, no bundler, no build step.**
- PDF: HTML/CSS rendered with Playwright (Chromium). The intermediate HTML is a deliberate artifact
  (`calendar.html` in the render work directory), the equivalent of the `.tex` file idea from the first brief.
- Local server binds to 127.0.0.1. API-only mode supports deploying the backend independently.
- The frontend reads the REST format catalog and sends photos plus settings as multipart only when generating a PDF. See `openapi.yaml`.

## Commands
```
npm install && npx playwright install chromium   # first time
npm run dev        # tsx watch, http://localhost:3000
npm run build && npm start
npm run typecheck
npm test           # needs Chromium (set CHROMIUM_PATH to use an existing binary)
npm run example    # a separate program that builds a calendar through the REST API
```
Env vars: `PORT` (3000), `CHROMIUM_PATH`, `API_ONLY`, `FRONTEND_ORIGIN`, `RENDER_TMP_DIR`, `RENDER_ARTIFACTS_DIR`. See README.

## Layout
```
src/types.ts        data shapes (CalendarFormat, Calendar, Holiday)
src/config.ts       paths, page size, limits
src/formats.ts      loads and validates formats/*.json
src/images.ts       JPEG/PNG validation, EXIF rotate, downscale to page size at 300 DPI
src/renderPdf.ts    HTML -> PDF with Playwright
src/validate.ts     request validation   src/api.ts  REST routes   src/app.ts / server.ts
formats/*.json      the pre-configured formats (one file = one format)
fonts/              bundled OFL fonts, embedded in the PDF
public/             the web UI and IndexedDB drafts
public/shared/      browser/PDF templates, layout, dates, holidays, and locale
test/               node:test suites (logic + API + real PDF generation)
```

## Rules of the road
- **Page order is fixed:** page 1 cover, then for each month a picture page followed by the month page, last page
  blank. 26 pages in total. The test asserts this; do not change it without the owner's say-so.
- A new format is a new JSON file in `formats/` (validated by `validateFormat`). Do not hard-code look-and-feel in
  `public/shared/renderHtml.js` if it can be a format field. Fonts: add the file to `fonts/` and list it in `font.files`.
- A new holiday set: add it to `HOLIDAY_SETS` and `holidaysFor` in `public/shared/holidays.js`, with tests, and add translations.
- Validate uploads by content in `processImage`. Use server-generated names for render files.
- Keep errors as `{"error": {"code", "message"}}` and messages written for the end user.
- Dates are handled in UTC (`Date.UTC`) to avoid time-zone surprises.
- Pictures are positioned by computed inches (`placePicture`), never by CSS `object-fit` or percentage heights. Keep the
  placement logic shared in `public/shared/layout.js` and update the tests when the placement changes.
- Update `openapi.yaml` whenever an endpoint changes.
- When you finish a piece of work: run `npm run typecheck && npm test`, tick the item in `plan.md`, and note any new
  decision in `README.md` ("Decisions").

## Known limits (also in plan.md)
- Holy-day rules follow the common US defaults; dioceses differ. Presented as a default, not a ruling.
- Layout was verified by rendering PDFs and viewing the pages; physical duplex printing has not been tested.
