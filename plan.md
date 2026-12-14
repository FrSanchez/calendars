# Plan

Status legend: [x] done, [ ] to do. Keep this list current: it is how we know the project is complete.

## Todo list

### Phase 0: Setup
- [x] Repo structure, TypeScript (ESM, strict), npm scripts, .gitignore
- [x] Playwright wired up, with `CHROMIUM_PATH` override

### Phase 1: Domain
- [x] Format JSON model + validation; formats "Classic" and "Modern"
- [x] Calendar model: year, format, holidays, margin, 12 picture slots
- [x] Month grid math (Sunday or Monday start, 4 to 6 rows)
- [x] Default year rule (December -> next year)
- [x] US federal holidays
- [x] Catholic holy days of obligation (labeled), optional
- [x] Locale tables (English, Spanish)

### Phase 2: REST API
- [x] Formats, holiday sets, defaults
- [x] Calendars: create, list, get, patch, delete (persisted on disk, survives restarts)
- [x] Pictures: upload/replace (JPEG/PNG, 25 MB, downscale to 300 DPI), get (+thumbnail), delete
- [x] Generate PDF; HTML preview endpoint
- [x] Validation and JSON errors
- [x] `openapi.yaml`

### Phase 3: Rendering
- [x] HTML for cover, picture, month and blank pages (11 x 8.5 in, optional 0.25 in margin)
- [x] Picture centered at the largest size that fits (no cropping)
- [x] Playwright PDF; verified 26 pages of 792 x 612 pt
- [x] Pages visually inspected for both formats

### Phase 4: Frontend
- [x] Library: previous calendars, modify, delete (confirm), new
- [x] Editor: name, year (stepper, field, slider), format, margins, holidays
- [x] 12 picture slots: choose, drag and drop, replace, remove, thumbnails
- [x] GENERATE at top and bottom, downloads the PDF
- [x] Autosave of every change

### Phase 5: Quality
- [x] Unit tests (dates, holidays, formats), API tests, real PDF test
- [x] Example client program (`npm run example`) using only the REST API
- [x] UI driven end to end with Playwright (create, edit, upload, reload persistence, download)
- [ ] Print a double-sided test on the owner's printer and confirm flip direction and margins
- [ ] Owner review of holy-day rules against their diocese
- [ ] Owner review of the look of both formats

### Phase 6: Documentation
- [x] AGENTS.md
- [x] README.md (including the conversation record)
- [x] plan.md

### Follow-up 1: picture fit and pan
- [x] Placement math (`src/layout.ts`): contain / match width / match height, pan on the cropped axis, unit tests
- [x] Explicit placement in the rendered HTML (no CSS percentage-height or object-fit dependence)
- [x] `PATCH /api/calendars/:id/images/:month` (fit, panX, panY) with validation; new upload resets placement
- [x] UI: Adjust dialog (fit choice, drag and arrow-key panning, faded cropped part, Center), tiles show the real crop
- [x] Verified in a browser: dialog result equals the generated PDF page
- [ ] Owner to confirm the original tall-picture problem is gone with their own photos (could not reproduce it here)

### Follow-up 2: browser-local editing and PDF API
- [x] Store drafts and a photo per month in IndexedDB. Support local import of existing drafts.
- [x] Preview the complete calendar in the browser with a diagonal PREVIEW watermark on each month page.
- [x] Send the settings, fit and pan, and optional photos in one request on Generate. Keep the API independently deployable.
- [x] Migrate the backend to AWS Lambda and choose a transport for full-size inputs and outputs.

### Follow-up 3: pdf-lib renderer (no browser)
- [x] `src/pdf/drawPdf.ts`: cover, picture, month and blank pages drawn with pdf-lib, reusing the shared layout, dates, holidays, locale and picture placement
- [x] Static DM Sans files (Regular, SemiBold) so Modern can be embedded; `formats/modern.json` points at them
- [x] Compared with the Chromium output page by page (`npm run compare`): same layout, cropping and text positions; differences are about 1 px (kerning, fractional column widths)
- [x] Tests that need no browser (`test/pdf.test.ts`): page count and size, fits, PNG alpha, no margin, Spanish, long name, fallback fonts
- [x] Lambda handlers (`uploads`, `generate`) call `drawPdf`; S3 transfer; SST config; Cognito sign-in; approval group
- [ ] Owner to review printed output of the pdf-lib renderer next to the Chromium one

## Ideas for future development
- Zoom beyond the page-fit sizes (free scale) and per-picture rotation
- More picture layouts (2, 3 or 4 pictures per page, collage, picture plus caption), selectable per month
- Crop and reposition tool, rotation, per-picture fit mode (contain or fill)
- More formats and fonts; format editor in the UI; per-calendar overrides of format values
- Cover options: picture on the cover, subtitle, custom text; back cover instead of the blank page
- More holiday sets: popular days (Valentine's, Halloween, Mother's Day), other countries, other religions,
  moon phases; custom events and birthdays (with a list per calendar)
- Show days of adjacent months in light grey; week numbers
- Paper sizes beyond 11 x 8.5 in (A4, A3), portrait, binding hole safe area, bleed and crop marks
- Calendar duplication ("start next year from this one"), import/export as a zip
- Per-diocese holy-day variants (e.g. Ascension on Sunday)
- Progress feedback for large uploads; reordering pictures by drag
- Optional PDF/X or CMYK output for print shops
- Docker image bundling Chromium; optional auth if it is ever hosted
