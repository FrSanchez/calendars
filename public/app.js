import { clearTokens, getSignedInUser, getValidIdToken, handleAuthCallback, loadCloudConfig, signOut, startLogin } from './auth.js';
import { addDraft, deleteDraft, getDraft, listDrafts, updateDraft } from './drafts.js';
import { preparePhotoForUpload } from './imagePrep.js';
import { importDrafts } from './importDrafts.js';
import { readPhoto } from './photos.js';
import { defaultYear } from './shared/calendarMath.js';
import { MIN_YEAR, MAX_YEAR, PAGE_WIDTH_IN, PAGE_HEIGHT_IN, STANDARD_MARGIN_IN } from './shared/config.js';
import { HOLIDAY_SETS } from './shared/holidays.js';
import { clamp01, placePicture } from './shared/layout.js';
import { renderCalendarHtml } from './shared/renderHtml.js';
const MONTHS = ['January','February','March','April','May','June','July','August','September','October','November','December'];
const $ = (sel) => document.querySelector(sel);
const app = $('#app');

let cloudConfig = null;
let apiBase = new URL($('meta[name="calendar-api"]').content.replace(/\/$/, '') + '/', document.baseURI);
let catalogKey = `calendar-builder:catalog:${apiBase.href}`;
let pendingGenerateId = null;
const previewUrls = new Map();
const photoEdits = new Map();
let catalog;
let cal = null;
let routeVersion = 0;
let pendingSaves = 0;
let pendingPhotos = 0;
let generating = false;

/* ---------- helpers ---------- */
function h(tag, attrs = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === false || v == null) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'class') el.className = v;
    else if (k in el && k !== 'list') el[k] = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const kid of kids.flat()) if (kid != null && kid !== false) el.append(kid.nodeType ? kid : document.createTextNode(kid));
  return el;
}

async function api(route, options) {
  const res = await fetch(new URL(route, apiBase), options);
  if (!res.ok) {
    let msg = `Request failed (${res.status}).`;
    try { msg = (await res.json()).error.message; } catch { /* not JSON */ }
    throw new Error(msg);
  }
  return res;
}

async function authApi(route, options, token) {
  const headers = new Headers(options?.headers);
  headers.set('Authorization', `Bearer ${token}`);
  const res = await fetch(new URL(route, apiBase), { ...options, headers });
  if (res.status === 401) {
    clearTokens();
    renderTopbar();
    throw new Error('Your session expired. Click Generate to sign in again.');
  }
  if (res.status === 403) {
    throw new Error('Your account is waiting for approval. If you were just approved, sign out and sign in again.');
  }
  if (!res.ok) {
    let msg = `Request failed (${res.status}).`;
    try { msg = (await res.json()).error.message; } catch { /* not JSON */ }
    throw new Error(msg);
  }
  return res;
}

function renderTopbar() {
  const actions = [];
  if (cloudConfig) {
    const user = getSignedInUser();
    if (user) {
      actions.push(h('button', { class: 'btn small', onclick: () => signOut(cloudConfig), title: user.email }, 'Sign out'));
    }
  }
  if (cal) actions.push(generateButtons());
  $('#topbar-actions').replaceChildren(...actions);
}

let toastTimer;
function toast(message, isError = false) {
  const t = $('#toast');
  t.textContent = message;
  t.className = isError ? 'error' : '';
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (t.hidden = true), isError ? 7000 : 3000);
}

function confirmDialog(text, okLabel) {
  const d = $('#confirm');
  $('#confirm-text').textContent = text;
  d.querySelector('button[value=ok]').textContent = okLabel;
  return new Promise((resolve) => {
    d.addEventListener('close', () => resolve(d.returnValue === 'ok'), { once: true });
    d.showModal();
  });
}

const formatDate = (iso) => new Date(iso).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
const formatName = (id) => catalog.formats.find((f) => f.id === id)?.name ?? id;

/* ---------- library ---------- */
async function showLibrary(version) {
  const list = (await listDrafts()).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  if (version !== routeVersion) return;
  const create = h('button', { class: 'btn primary', onclick: createCalendar }, 'New calendar');
  const directory = h('input', { type: 'file', webkitdirectory: true, hidden: true });
  const importButton = h('button', { class: 'link', onclick: () => directory.click() }, 'Import saved calendars');
  directory.addEventListener('change', async () => {
    if (!directory.files.length) return;
    importButton.disabled = true;
    try {
      const { imported, skipped } = await importDrafts(directory.files, catalog.formats);
      toast(imported || skipped ? `Imported ${imported} drafts. Skipped ${skipped} existing or unreadable drafts.` : 'Choose the former data/calendars folder.', !imported);
      if (version === routeVersion) await showLibrary(version);
    } catch (e) { toast(e.message, true); }
    finally { importButton.disabled = false; directory.value = ''; }
  });
  $('#topbar-actions').replaceChildren();
  app.replaceChildren(
    h('div', { class: 'lib-head' }, h('div', {}, h('h1', {}, 'Your calendars'), h('p', { class: 'muted' }, 'Drafts are saved in this browser. Open one to change its photos or format.')), list.length ? create : null),
    list.length
      ? h('div', { class: 'cards' }, list.map(calendarCard))
      : h('div', { class: 'empty' }, h('h2', {}, 'No calendars yet'), h('p', { class: 'muted' }, 'Start one, add up to twelve photos, and download a print-ready PDF.'), create),
    h('p', {}, importButton, directory),
  );
}

function calendarCard(c) {
  return h('article', { class: 'card' },
    h('h2', {}, c.name),
    h('div', { class: 'meta' }, `${c.year} · ${formatName(c.formatId)} · ${Object.keys(c.images).length} of 12 photos`, h('br'), `Edited ${formatDate(c.updatedAt)}`),
    h('div', { class: 'actions' },
      h('a', { class: 'btn', href: `#/c/${c.id}` }, 'Modify'),
      h('button', { class: 'btn danger', onclick: async () => {
        if (!(await confirmDialog(`Delete “${c.name}” and its photos? This cannot be undone.`, 'Delete'))) return;
        try {
          const version = routeVersion;
          await deleteDraft(c.id);
          toast('Calendar deleted.');
          if (version === routeVersion) await showLibrary(version);
        } catch (e) { toast(e.message, true); }
      } }, 'Delete')));
}

async function createCalendar() {
  try {
    const year = defaultYear();
    const format = catalog.formats.find((f) => f.id === catalog.defaultFormatId);
    const created = {
      id: crypto.randomUUID(), name: `My ${year} calendar`, year, formatId: format.id,
      holidays: [...format.defaultHolidays], margin: 'standard', images: {}, updatedAt: new Date().toISOString(),
    };
    await addDraft(created);
    location.hash = `#/c/${created.id}`;
  } catch (e) { toast(e.message, true); }
}

/* ---------- editor ---------- */
async function showEditor(id, version) {
  const draft = await getDraft(id);
  if (version !== routeVersion) return;
  if (!draft) { toast('That calendar could not be found in this browser.', true); location.hash = '#/'; return; }
  cal = draft;
  renderEditor();
}

function generateButtons() {
  return h('button', { class: 'btn primary gen', onclick: generate, disabled: generating || pendingPhotos > 0 }, generating ? 'Generating…' : 'Generate');
}

function renderEditor() {
  const minYear = MIN_YEAR, maxYear = MAX_YEAR;
  const sliderMin = 1990, sliderMax = 2100;

  const yearInput = h('input', { type: 'number', id: 'year', min: minYear, max: maxYear, value: cal.year, 'aria-label': 'Year' });
  const slider = h('input', { type: 'range', min: sliderMin, max: sliderMax, value: Math.min(Math.max(cal.year, sliderMin), sliderMax), 'aria-label': 'Scroll to a year' });
  const setYear = (y) => {
    y = Math.min(Math.max(Math.round(Number(y)), minYear), maxYear);
    if (!Number.isFinite(y)) return;
    cal.year = y; yearInput.value = y; slider.value = Math.min(Math.max(y, sliderMin), sliderMax);
    queueSave({ year: y });
  };
  yearInput.addEventListener('change', () => setYear(yearInput.value));
  slider.addEventListener('input', () => setYear(slider.value));

  const format = catalog.formats.find((f) => f.id === cal.formatId);
  const formatHint = h('p', { class: 'hint' }, format?.description ?? '');
  const formatSelect = h('select', { id: 'format', onchange: (e) => {
    cal.formatId = e.target.value; formatHint.textContent = catalog.formats.find((f) => f.id === cal.formatId).description;
    queueSave({ formatId: cal.formatId });
  } }, catalog.formats.map((f) => h('option', { value: f.id, selected: f.id === cal.formatId }, f.name)));

  const holidayBoxes = HOLIDAY_SETS.map((s) => h('label', { class: 'choice' },
    h('input', { type: 'checkbox', checked: cal.holidays.includes(s.id), onchange: (e) => {
      cal.holidays = e.target.checked ? [...new Set([...cal.holidays, s.id])] : cal.holidays.filter((x) => x !== s.id);
      queueSave({ holidays: cal.holidays });
    } }), s.name));

  const marginRadio = (value, label) => h('label', { class: 'choice' },
    h('input', { type: 'radio', name: 'margin', value, checked: cal.margin === value, onchange: () => {
      cal.margin = value; queueSave({ margin: value });
      for (let m = 1; m <= 12; m++) replaceTile(m); // pictures are placed inside the margins
    } }), label);

  const nameInput = h('input', { class: 'name-input', value: cal.name, maxLength: 100, 'aria-label': 'Calendar name', onchange: (e) => {
    const v = e.target.value.trim();
    if (!v) { e.target.value = cal.name; return; }
    cal.name = v; queueSave({ name: v });
  } });

  renderTopbar();
  app.replaceChildren(
    h('div', { class: 'ed-head' }, h('a', { class: 'back', href: '#/' }, '← Your calendars'), nameInput),
    h('section', { class: 'settings', 'aria-label': 'Calendar settings' },
      h('fieldset', {}, h('legend', {}, 'Year'),
        h('div', { class: 'year-row' },
          h('button', { class: 'btn', 'aria-label': 'Previous year', onclick: () => setYear(cal.year - 1) }, '‹'), yearInput,
          h('button', { class: 'btn', 'aria-label': 'Next year', onclick: () => setYear(cal.year + 1) }, '›')),
        slider),
      h('div', {}, h('label', { class: 'lbl', for: 'format' }, 'Format'), formatSelect, formatHint),
      h('fieldset', {}, h('legend', {}, 'Margins'), marginRadio('standard', '0.25 in, for home printers'), marginRadio('none', 'None, edge to edge')),
      h('fieldset', {}, h('legend', {}, 'Holidays'), holidayBoxes)),
    h('div', { class: 'photos-head' },
      h('h2', {}, 'Photos'),
      h('div', {}, h('span', { class: 'save-state', id: 'save-state' }, 'Saved'), ' ', h('button', { class: 'link', onclick: openPreview }, 'Preview pages'))),
    h('div', { class: 'tiles', id: 'tiles' }, Array.from({ length: 12 }, (_, i) => tile(i + 1))),
    h('div', { class: 'bottom' }, generateButtons()),
  );
}

function photoUrl(image) {
  if (!previewUrls.has(image.preview)) previewUrls.set(image.preview, URL.createObjectURL(image.preview));
  return previewUrls.get(image.preview);
}

function releaseUnusedPhotoUrls() {
  const used = new Set(Object.values(cal?.images ?? {}).map((image) => image.preview));
  for (const [blob, url] of previewUrls) {
    if (!used.has(blob)) {
      URL.revokeObjectURL(url);
      previewUrls.delete(blob);
    }
  }
}

const marginIn = () => cal.margin === 'none' ? 0 : STANDARD_MARGIN_IN;

/**
 * A page-shaped sheet showing a picture the way it will print (inside the margins, cropped if it overflows).
 * With ghost, the cropped-away part is also shown faded. update(img) repositions without reloading the image.
 */
function pictureSheet(month, img, { ghost = false } = {}) {
  const PW = PAGE_WIDTH_IN, PH = PAGE_HEIGHT_IN;
  const src = photoUrl(img);
  const alt = `${MONTHS[month - 1]} photo (${img.originalName})`;
  const main = h('img', { src, alt, draggable: false });
  const ghostImg = ghost ? h('img', { src, alt: '', draggable: false, class: 'ghost' }) : null;
  const frame = h('div', { class: 'frame' }, main);
  const badge = h('span', { class: 'badge', hidden: true }, 'Cropped');
  const sheet = h('div', { class: 'sheet' }, ghostImg, frame, ghost ? null : badge);
  const pct = (v, total) => `${+(v / total * 100).toFixed(4)}%`;

  function update(current) {
    const m = marginIn(), bw = PW - 2 * m, bh = PH - 2 * m;
    const p = placePicture(current, bw, bh);
    Object.assign(frame.style, { left: pct(m, PW), top: pct(m, PH), width: pct(bw, PW), height: pct(bh, PH) });
    Object.assign(main.style, { left: pct(p.x, bw), top: pct(p.y, bh), width: pct(p.w, bw), height: pct(p.h, bh) });
    if (ghostImg) Object.assign(ghostImg.style, { left: pct(m + p.x, PW), top: pct(m + p.y, PH), width: pct(p.w, PW), height: pct(p.h, PH) });
    const canX = p.w > bw + 1e-6, canY = p.h > bh + 1e-6;
    badge.hidden = !(canX || canY);
    return { placement: p, box: { w: bw, h: bh }, canX, canY };
  }
  update(img);
  return { sheet, update };
}

const FIT_CHOICES = [
  ['contain', 'Whole picture', 'Nothing is cut off. Borders appear where the picture does not fill the page.'],
  ['width', 'Match page width', 'As wide as the page. If the picture is taller, move it up or down.'],
  ['height', 'Match page height', 'As tall as the page. If the picture is wider, move it left or right.'],
];

function openAdjust(month) {
  const orig = cal.images[String(month)];
  if (!orig) return;
  const draft = { ...orig };
  const d = $('#adjust');
  const { sheet, update } = pictureSheet(month, draft, { ghost: true });
  const stage = h('div', { class: 'stage', tabIndex: 0, role: 'group', 'aria-label': 'Picture preview. Drag it, or use the arrow keys, to choose which part shows.' }, sheet);
  const hint = h('p', { class: 'hint' });
  let info;

  function redraw() {
    info = update(draft);
    stage.classList.toggle('pan', info.canX || info.canY);
    hint.textContent = info.canX || info.canY
      ? `Drag the picture ${info.canX && info.canY ? 'in any direction' : info.canX ? 'left or right' : 'up or down'} to choose the part you want. The faded part will not print.`
      : 'The whole picture is shown, so there is nothing to move.';
  }

  let drag = null;
  stage.addEventListener('pointerdown', (e) => {
    if (!(info.canX || info.canY)) return;
    stage.setPointerCapture(e.pointerId);
    drag = { sx: e.clientX, sy: e.clientY, p: { ...info.placement }, inPerPx: PAGE_WIDTH_IN / stage.getBoundingClientRect().width };
  });
  stage.addEventListener('pointermove', (e) => {
    if (!drag) return;
    const { p } = drag, b = info.box;
    if (info.canX) draft.panX = clamp01((p.x + (e.clientX - drag.sx) * drag.inPerPx) / (b.w - p.w));
    if (info.canY) draft.panY = clamp01((p.y + (e.clientY - drag.sy) * drag.inPerPx) / (b.h - p.h));
    redraw();
  });
  for (const ev of ['pointerup', 'pointercancel']) stage.addEventListener(ev, () => (drag = null));
  stage.addEventListener('keydown', (e) => {
    const step = { ArrowLeft: [-0.05, 0], ArrowRight: [0.05, 0], ArrowUp: [0, -0.05], ArrowDown: [0, 0.05] }[e.key];
    if (!step) return;
    e.preventDefault();
    // Arrow moves the view over the picture, so the picture moves the opposite way on screen.
    if (info.canX) draft.panX = clamp01(draft.panX + step[0]);
    if (info.canY) draft.panY = clamp01(draft.panY + step[1]);
    redraw();
  });

  const fits = h('fieldset', { class: 'fits' }, h('legend', {}, 'Size'),
    FIT_CHOICES.map(([value, label, help]) => h('label', { class: 'choice fit' },
      h('input', { type: 'radio', name: 'fit', value, checked: draft.fit === value, onchange: () => { draft.fit = value; redraw(); } }),
      h('span', {}, h('strong', {}, label), h('br'), h('span', { class: 'muted' }, help)))));

  const save = h('button', { class: 'btn primary', onclick: async (e) => {
    e.target.disabled = true;
    try {
      const current = cal;
      if (current.images[month] !== orig) { d.close(); return; }
      await updateDraft(current.id, { images: { [month]: draft } });
      if (cal === current && current.images[month] === orig) {
        current.images[month] = draft;
        replaceTile(month);
      }
      d.close();
    } catch (err) { toast(err.message, true); e.target.disabled = false; }
  } }, 'Save');

  d.replaceChildren(
    h('h2', {}, `${MONTHS[month - 1]} picture`),
    stage, hint, fits,
    h('div', { class: 'dialog-actions' },
      h('button', { class: 'btn', onclick: () => { draft.panX = 0.5; draft.panY = 0.5; redraw(); } }, 'Center'),
      h('span', { class: 'spacer' }),
      h('button', { class: 'btn', onclick: () => d.close() }, 'Cancel'), save));
  redraw();
  d.showModal();
}

function tile(month) {
  const img = cal.images[String(month)];
  const input = h('input', { type: 'file', accept: 'image/jpeg,image/png', hidden: true, onchange: () => { if (input.files[0]) choosePhoto(month, input.files[0]); } });
  const choose = () => input.click();
  const sheet = img
    ? (() => {
        const { sheet: s } = pictureSheet(month, img);
        Object.assign(s, { role: 'button', tabIndex: 0, title: 'Adjust how this picture fits the page', onclick: () => openAdjust(month), onkeydown: (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openAdjust(month); } } });
        s.setAttribute('role', 'button'); s.setAttribute('tabindex', '0');
        s.classList.add('adjustable');
        return s;
      })()
    : h('div', { class: 'sheet empty-slot', role: 'button', tabIndex: 0, onclick: choose, onkeydown: (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); choose(); } } },
        h('span', { class: 'muted' }, 'Drop a JPEG or PNG here, or click to choose'));
  for (const ev of ['dragenter', 'dragover']) sheet.addEventListener(ev, (e) => { e.preventDefault(); sheet.classList.add('drag'); });
  for (const ev of ['dragleave', 'drop']) sheet.addEventListener(ev, () => sheet.classList.remove('drag'));
  sheet.addEventListener('drop', (e) => { e.preventDefault(); if (e.dataTransfer.files[0]) choosePhoto(month, e.dataTransfer.files[0]); });

  return h('div', { class: 'tile', id: `tile-${month}` }, sheet,
    h('div', { class: 'tile-foot' }, h('span', { class: 'month' }, MONTHS[month - 1]),
      h('span', { class: 'row' },
        img ? h('button', { class: 'link', onclick: () => openAdjust(month) }, 'Adjust') : null,
        img ? h('button', { class: 'link', onclick: choose }, 'Replace') : h('button', { class: 'link', onclick: choose }, 'Choose photo'),
        img ? h('button', { class: 'link danger', onclick: () => removeImage(month) }, 'Remove') : null)),
    input);
}

function replaceTile(month) { $(`#tile-${month}`)?.replaceWith(tile(month)); }

async function choosePhoto(month, file) {
  const current = cal;
  const key = `${current.id}/${month}`;
  const edit = Symbol();
  photoEdits.set(key, edit);
  pendingPhotos++;
  refreshGenerate();
  const busy = h('div', { class: 'busy' }, 'Reading photo…');
  $(`#tile-${month} .sheet`)?.append(busy);
  try {
    const image = await readPhoto(file);
    if (photoEdits.get(key) !== edit) return;
    await updateDraft(current.id, { images: { [month]: image } });
    if (photoEdits.get(key) === edit) {
      if (cal?.id === current.id) {
        cal.images[month] = image;
        replaceTile(month);
      }
      if (!cal && location.hash.replace(/^#/, '') === '/') await showLibrary(routeVersion);
    }
  } catch (e) { if (photoEdits.get(key) === edit) toast(e.message, true); }
  finally {
    busy.remove();
    if (photoEdits.get(key) === edit) photoEdits.delete(key);
    pendingPhotos--;
    if (!$('#preview').open) releaseUnusedPhotoUrls();
    refreshGenerate();
  }
}

async function removeImage(month) {
  const current = cal;
  const key = `${current.id}/${month}`;
  photoEdits.delete(key); // a removal supersedes a replacement still decoding
  pendingPhotos++;
  refreshGenerate();
  try {
    await updateDraft(current.id, { images: { [month]: null } });
    if (cal?.id !== current.id) return;
    delete cal.images[month];
    replaceTile(month);
    if (!preview.open) releaseUnusedPhotoUrls();
  } catch (e) { toast(e.message, true); }
  finally { pendingPhotos--; refreshGenerate(); }
}

/* ---------- saving ---------- */
function setSaveState(text) { const el = $('#save-state'); if (el) el.textContent = text; }

async function queueSave(patch) {
  const current = cal;
  pendingSaves++;
  let saved = false;
  setSaveState('Saving…');
  try {
    await updateDraft(current.id, patch);
    saved = true;
  } catch (e) {
    toast(e.message, true);
  } finally {
    pendingSaves--;
    if (cal === current) setSaveState(saved ? (pendingSaves ? 'Saving…' : 'Saved') : 'Not saved');
  }
}

/* ---------- preview ---------- */
const preview = $('#preview');
const previewFrame = preview.querySelector('iframe');
function resizePreview() {
  if (!preview.open || !previewFrame.contentDocument) return;
  const zoom = Math.min(1, Math.max(0.1, (previewFrame.clientWidth - 38) / (PAGE_WIDTH_IN * 96)));
  previewFrame.contentDocument.documentElement?.style.setProperty('--preview-zoom', zoom);
}
previewFrame.addEventListener('load', resizePreview);
new ResizeObserver(resizePreview).observe(previewFrame);
preview.addEventListener('close', () => {
  if (preview.open) return;
  previewFrame.removeAttribute('srcdoc');
  releaseUnusedPhotoUrls();
});

function openPreview() {
  const format = catalog.formats.find((f) => f.id === cal.formatId);
  if (!format) return toast('This calendar format is unavailable.', true);
  previewFrame.srcdoc = renderCalendarHtml(cal, format, {
    imageHref: (month) => photoUrl(cal.images[month]),
    fontSrc: (file) => new URL(`./fonts/${encodeURIComponent(file)}`, document.baseURI).href,
    preview: true,
  });
  preview.showModal();
}

/* ---------- generate ---------- */
function triggerPdfDownload(blob, filename) {
  const a = h('a', { href: URL.createObjectURL(blob), download: filename });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 10000);
}

async function generateCloud(token) {
  const { name, year, formatId, holidays, margin, images } = cal;
  const entries = Object.entries(images);
  const prepared = {};
  const months = {};

  for (const [month, image] of entries) {
    prepared[month] = await preparePhotoForUpload(image.original);
    months[month] = { contentType: 'image/jpeg', size: prepared[month].size };
  }

  const photos = {};
  if (entries.length) {
    const upRes = await authApi('uploads', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ months }),
    }, token);
    const { uploads } = await upRes.json();

    // Upload up to 3 photos at a time so we don't saturate the connection
    const queue = [...entries];
    async function uploadNext() {
      while (queue.length) {
        const [month, image] = queue.shift();
        const slot = uploads[month];
        const s3Res = await fetch(slot.url, {
          method: 'PUT',
          headers: slot.headers,
          body: prepared[month],
        });
        if (!s3Res.ok) throw new Error(`Could not upload photo for ${MONTHS[Number(month) - 1]}.`);
        photos[month] = { key: slot.key, fit: image.fit, panX: image.panX, panY: image.panY };
      }
    }
    await Promise.all(Array.from({ length: Math.min(3, queue.length) }, uploadNext));
  }

  const genRes = await authApi('generate', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ name, year, formatId, holidays, margin, photos }),
  }, token);
  const { url, filename } = await genRes.json();
  const pdfRes = await fetch(url);
  if (!pdfRes.ok) throw new Error('Could not download the generated PDF.');
  triggerPdfDownload(await pdfRes.blob(), filename ?? `calendar-${year}.pdf`);
  const missing = 12 - entries.length;
  toast(missing ? `PDF ready. ${missing} month${missing > 1 ? 's have' : ' has'} no photo yet.` : 'PDF ready.');
}

async function generate() {
  if (generating || pendingPhotos) return;
  if (cloudConfig) {
    const token = await getValidIdToken(cloudConfig);
    if (!token) {
      await startLogin(cloudConfig, cal.id);
      return;
    }
    generating = true;
    refreshGenerate();
    try {
      await generateCloud(token);
    } catch (e) { toast(e.message, true); }
    finally { generating = false; refreshGenerate(); }
    return;
  }

  const { name, year, formatId, holidays, margin, images } = cal;
  const form = new FormData();
  const photos = {};
  for (const [month, image] of Object.entries(images)) {
    const { fit, panX, panY, original } = image;
    photos[month] = { fit, panX, panY };
    form.set(`month${month}`, original);
  }
  form.set('settings', JSON.stringify({ name, year, formatId, holidays, margin, photos }));
  generating = true;
  refreshGenerate();
  try {
    const res = await api('generate', { method: 'POST', body: form });
    const blob = await res.blob();
    const disposition = res.headers.get('content-disposition') ?? '';
    const utf8 = /filename\*=UTF-8''([^;]+)/i.exec(disposition)?.[1];
    const fallback = /(?:^|;)\s*filename=(?:"([^"]+)"|([^;]+))/i.exec(disposition);
    const filename = utf8 ? decodeURIComponent(utf8) : (fallback?.[1] ?? fallback?.[2]?.trim());
    triggerPdfDownload(blob, filename ?? `calendar-${year}.pdf`);
    const missing = 12 - Object.keys(photos).length;
    toast(missing ? `PDF ready. ${missing} month${missing > 1 ? 's have' : ' has'} no photo yet.` : 'PDF ready.');
  } catch (e) { toast(e.message, true); }
  finally { generating = false; refreshGenerate(); }
}

function refreshGenerate() {
  document.querySelectorAll('.gen').forEach((b) => {
    b.disabled = generating || pendingPhotos > 0;
    b.textContent = generating ? 'Generating…' : 'Generate';
  });
}

/* ---------- boot ---------- */
async function route() {
  const version = ++routeVersion;
  for (const d of [preview, $('#adjust')]) if (d.open) d.close();
  cal = null;
  releaseUnusedPhotoUrls();
  renderTopbar();
  app.replaceChildren();
  const m = /^#\/c\/([0-9a-f-]{36})$/.exec(location.hash);
  try {
    await (m ? showEditor(m[1], version) : showLibrary(version));
    if (m && pendingGenerateId === m[1] && cal && cal.id === m[1]) {
      pendingGenerateId = null;
      await generate();
    }
  } catch (e) { toast(e.message, true); }
}

async function boot() {
  cloudConfig = await loadCloudConfig();
  let authError = null;
  if (cloudConfig) {
    apiBase = new URL(cloudConfig.apiUrl + '/', document.baseURI);
    catalogKey = `calendar-builder:catalog:${apiBase.href}`;
    const authResult = await handleAuthCallback(cloudConfig);
    if (authResult.error) authError = authResult.error;
    if (authResult.pendingGenerate) pendingGenerateId = authResult.pendingGenerate;
  }
  try {
    catalog = await (await api('catalog')).json();
    try { localStorage.setItem(catalogKey, JSON.stringify(catalog)); } catch { /* storage may be restricted */ }
  } catch (e) {
    try { catalog = JSON.parse(localStorage.getItem(catalogKey)); } catch { /* no usable saved catalog */ }
    if (!catalog) { app.textContent = `Could not load the calendar formats: ${e.message}`; return; }
  }
  window.addEventListener('hashchange', route);
  await route();
  if (authError) toast(authError, true);
}
boot();
