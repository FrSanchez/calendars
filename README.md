# Calendar Builder

A proof-of-concept web app that builds printable photo calendars as PDF. Pages are 11 x 8.5 in (landscape), meant to be
printed double-sided and bound as a wall calendar: picture on top, month on the bottom.

## Quick start
```bash
npm install
npx playwright install chromium    # once. Or set CHROMIUM_PATH to an existing Chromium
npm run dev                        # http://localhost:3000
```
Production style: `npm run build && npm start`. Tests: `npm test`. Settings: `PORT`, `DATA_DIR` (default `./data`),
`CHROMIUM_PATH`.

Open the page: you see your saved calendars (modify, delete, or start a new one). In the editor choose the year,
format, margins and holidays, add up to 12 photos, and press **GENERATE** (top or bottom). Every change is saved
automatically, and drafts survive a server restart.

## What the PDF contains (26 pages)
| Page | Content |
|---|---|
| 1 | Cover: calendar name and year |
| 2, 4, 6 ... 24 | Picture of the month (January is page 2), centered at the largest size that fits, never cropped or stretched |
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
carry a "Cropped" tag in the grid. Replacing a picture resets it to "Whole picture", centered. Over the API:
`PATCH /api/calendars/:id/images/:month` with `{"fit": "width", "panY": 1}`.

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

## REST API
Full description in `openapi.yaml`. Summary:
```
GET    /api/formats, /api/formats/:id, /api/holiday-sets, /api/defaults
GET    /api/calendars                      POST /api/calendars
GET    /api/calendars/:id                  PATCH /api/calendars/:id        DELETE /api/calendars/:id
PUT    /api/calendars/:id/images/:month    GET (?w=width)   PATCH (fit, panX, panY)   DELETE
                                           month = 1..12, multipart field "image"
GET    /api/calendars/:id/preview.html     the intermediate HTML
POST   /api/calendars/:id/generate         returns the PDF
```
A separate program can build a whole calendar with `npm run example` (see `scripts/generate-example.mjs`):
```bash
node scripts/generate-example.mjs --year 2027 --format modern --images ./photos --holidays us-federal,catholic-obligation --out my.pdf
```

## How it works
`Calendar` + `Format` -> `renderHtml.ts` builds one HTML file (CSS grid, `@page { size: 11in 8.5in }`) -> written to
`data/calendars/<id>/build/calendar.html` with relative links to the pictures -> Playwright prints it to PDF. Uploaded
pictures are validated by content (JPEG/PNG only, up to 25 MB), rotated per EXIF, and downscaled to at most 3300 x 2550 px
(a full page at 300 DPI); they are never enlarged.

## Decisions
- HTML/CSS + Playwright over LaTeX (heavy dependency, awkward exact grids), Markdown + pandoc (weak page control) and
  PDFKit (everything drawn by hand). CSS grid maps naturally onto a calendar and the HTML doubles as a preview.
- Files on disk instead of a database: simple, inspectable, and easy to back up (`data/`).
- Express binds to 127.0.0.1 only; there is no authentication because it runs locally.
- A PNG without transparency is stored as JPEG (much smaller); PNGs with transparency stay PNG.
- Default year: the current year, except in December when it is next year.
- Picture placement is computed (size and offset in inches, in `src/layout.ts`) and written into the HTML, instead of
  relying on CSS `object-fit`/percentage heights, so the PDF cannot depend on how a browser resolves them. The UI
  repeats the same few lines of math in `public/app.js`; keep the two in step (tests cover the server side).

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
