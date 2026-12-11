'use strict';
const MONTHS = ['January','February','March','April','May','June','July','August','September','October','November','December'];
const $ = (sel) => document.querySelector(sel);
const app = $('#app');

let meta = null;        // { defaults, formats, holidaySets }
let cal = null;         // calendar being edited
let saveTimer = null;
let pendingPatch = {};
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

async function api(method, url, body) {
  const opts = { method, headers: {} };
  if (body instanceof FormData) opts.body = body;
  else if (body !== undefined) { opts.headers['content-type'] = 'application/json'; opts.body = JSON.stringify(body); }
  const res = await fetch('/api' + url, opts);
  if (!res.ok) {
    let msg = `Request failed (${res.status}).`;
    try { msg = (await res.json()).error.message; } catch { /* not JSON */ }
    throw new Error(msg);
  }
  return res;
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
const formatName = (id) => meta.formats.find((f) => f.id === id)?.name ?? id;

/* ---------- library ---------- */
async function showLibrary() {
  await flushSave();
  cal = null;
  $('#topbar-actions').replaceChildren();
  const list = await (await api('GET', '/calendars')).json();
  const create = h('button', { class: 'btn primary', onclick: createCalendar }, 'New calendar');
  app.replaceChildren(
    h('div', { class: 'lib-head' }, h('div', {}, h('h1', {}, 'Your calendars'), h('p', { class: 'muted' }, 'Drafts are saved automatically. Open one to change its photos or format.')), list.length ? create : null),
    list.length
      ? h('div', { class: 'cards' }, list.map(calendarCard))
      : h('div', { class: 'empty' }, h('h2', {}, 'No calendars yet'), h('p', { class: 'muted' }, 'Start one, add up to twelve photos, and download a print-ready PDF.'), create),
  );
}

function calendarCard(c) {
  return h('article', { class: 'card' },
    h('h2', {}, c.name),
    h('div', { class: 'meta' }, `${c.year} · ${formatName(c.formatId)} · ${c.imageCount} of 12 photos`, h('br'), `Edited ${formatDate(c.updatedAt)}`),
    h('div', { class: 'actions' },
      h('a', { class: 'btn', href: `#/c/${c.id}` }, 'Modify'),
      h('button', { class: 'btn danger', onclick: async () => {
        if (!(await confirmDialog(`Delete “${c.name}” and its photos? This cannot be undone.`, 'Delete'))) return;
        try { await api('DELETE', `/calendars/${c.id}`); toast('Calendar deleted.'); showLibrary(); } catch (e) { toast(e.message, true); }
      } }, 'Delete')));
}

async function createCalendar() {
  try {
    const created = await (await api('POST', '/calendars', {})).json();
    location.hash = `#/c/${created.id}`;
  } catch (e) { toast(e.message, true); }
}

/* ---------- editor ---------- */
async function showEditor(id) {
  await flushSave();
  try { cal = await (await api('GET', `/calendars/${id}`)).json(); }
  catch (e) { toast(e.message, true); location.hash = '#/'; return; }
  renderEditor();
}

function generateButtons() {
  return h('button', { class: 'btn primary gen', onclick: generate, disabled: generating }, generating ? 'GENERATING…' : 'GENERATE');
}

function renderEditor() {
  const { minYear, maxYear } = meta.defaults;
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

  const format = meta.formats.find((f) => f.id === cal.formatId);
  const formatHint = h('p', { class: 'hint' }, format?.description ?? '');
  const formatSelect = h('select', { id: 'format', onchange: (e) => {
    cal.formatId = e.target.value; formatHint.textContent = meta.formats.find((f) => f.id === cal.formatId).description;
    queueSave({ formatId: cal.formatId });
  } }, meta.formats.map((f) => h('option', { value: f.id, selected: f.id === cal.formatId }, f.name)));

  const holidayBoxes = meta.holidaySets.map((s) => h('label', { class: 'choice' },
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

  $('#topbar-actions').replaceChildren(generateButtons());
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
      h('div', {}, h('span', { class: 'save-state', id: 'save-state' }, 'Saved'), ' ', h('a', { class: 'link', href: `/api/calendars/${cal.id}/preview.html`, target: '_blank', rel: 'noopener' }, 'Preview pages'))),
    h('div', { class: 'tiles', id: 'tiles' }, Array.from({ length: 12 }, (_, i) => tile(i + 1))),
    h('div', { class: 'bottom' }, generateButtons()),
  );
}

/* ---------- picture placement (same math as src/layout.ts) ---------- */
const clamp01 = (n) => (Number.isFinite(n) ? Math.min(1, Math.max(0, n)) : 0.5);

function placePicture(img, boxW, boxH) {
  const scale = img.fit === 'width' ? boxW / img.width : img.fit === 'height' ? boxH / img.height : Math.min(boxW / img.width, boxH / img.height);
  const w = img.width * scale, hgt = img.height * scale;
  return {
    w, h: hgt,
    x: w <= boxW ? (boxW - w) / 2 : (boxW - w) * clamp01(img.panX),
    y: hgt <= boxH ? (boxH - hgt) / 2 : (boxH - hgt) * clamp01(img.panY),
  };
}

const marginIn = () => (cal.margin === 'none' ? 0 : meta.defaults.standardMarginIn);

/**
 * A page-shaped sheet showing a picture the way it will print (inside the margins, cropped if it overflows).
 * With ghost, the cropped-away part is also shown faded. update(img) repositions without reloading the image.
 */
function pictureSheet(month, img, { width, ghost = false }) {
  const { pageWidthIn: PW, pageHeightIn: PH } = meta.defaults;
  const src = `/api/calendars/${cal.id}/images/${month}?w=${width}&v=${encodeURIComponent(img.uploadedAt)}`;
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
  const { sheet, update } = pictureSheet(month, draft, { width: 1600, ghost: true });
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
    drag = { sx: e.clientX, sy: e.clientY, p: { ...info.placement }, inPerPx: meta.defaults.pageWidthIn / stage.getBoundingClientRect().width };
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
      cal = await (await api('PATCH', `/calendars/${cal.id}/images/${month}`, { fit: draft.fit, panX: draft.panX, panY: draft.panY })).json();
      replaceTile(month);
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
  const input = h('input', { type: 'file', accept: 'image/jpeg,image/png', hidden: true, onchange: () => { if (input.files[0]) upload(month, input.files[0]); } });
  const choose = () => input.click();
  const sheet = img
    ? (() => {
        const { sheet: s } = pictureSheet(month, img, { width: 700 });
        Object.assign(s, { role: 'button', tabIndex: 0, title: 'Adjust how this picture fits the page', onclick: () => openAdjust(month), onkeydown: (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openAdjust(month); } } });
        s.setAttribute('role', 'button'); s.setAttribute('tabindex', '0');
        s.classList.add('adjustable');
        return s;
      })()
    : h('div', { class: 'sheet empty-slot', role: 'button', tabIndex: 0, onclick: choose, onkeydown: (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); choose(); } } },
        h('span', { class: 'muted' }, 'Drop a JPEG or PNG here, or click to choose'));
  for (const ev of ['dragenter', 'dragover']) sheet.addEventListener(ev, (e) => { e.preventDefault(); sheet.classList.add('drag'); });
  for (const ev of ['dragleave', 'drop']) sheet.addEventListener(ev, () => sheet.classList.remove('drag'));
  sheet.addEventListener('drop', (e) => { e.preventDefault(); if (e.dataTransfer.files[0]) upload(month, e.dataTransfer.files[0]); });

  return h('div', { class: 'tile', id: `tile-${month}` }, sheet,
    h('div', { class: 'tile-foot' }, h('span', { class: 'month' }, MONTHS[month - 1]),
      h('span', { class: 'row' },
        img ? h('button', { class: 'link', onclick: () => openAdjust(month) }, 'Adjust') : null,
        img ? h('button', { class: 'link', onclick: choose }, 'Replace') : h('button', { class: 'link', onclick: choose }, 'Choose photo'),
        img ? h('button', { class: 'link danger', onclick: () => removeImage(month) }, 'Remove') : null)),
    input);
}

function replaceTile(month) { $(`#tile-${month}`)?.replaceWith(tile(month)); }

async function upload(month, file) {
  if (!/^image\/(jpeg|png)$/.test(file.type)) return toast('Only JPEG and PNG pictures are supported.', true);
  if (file.size > meta.defaults.maxUploadBytes) return toast(`That picture is larger than ${meta.defaults.maxUploadBytes / 1024 / 1024} MB.`, true);
  const sheet = $(`#tile-${month} .sheet`);
  sheet?.append(h('div', { class: 'busy' }, 'Uploading…'));
  try {
    const form = new FormData(); form.append('image', file);
    cal = await (await api('PUT', `/calendars/${cal.id}/images/${month}`, form)).json();
  } catch (e) { toast(e.message, true); }
  replaceTile(month);
}

async function removeImage(month) {
  try { cal = await (await api('DELETE', `/calendars/${cal.id}/images/${month}`)).json(); } catch (e) { return toast(e.message, true); }
  replaceTile(month);
}

/* ---------- saving ---------- */
function setSaveState(text) { const el = $('#save-state'); if (el) el.textContent = text; }

function queueSave(patch) {
  Object.assign(pendingPatch, patch);
  setSaveState('Saving…');
  clearTimeout(saveTimer);
  saveTimer = setTimeout(flushSave, 500);
}

async function flushSave() {
  clearTimeout(saveTimer);
  if (!cal || !Object.keys(pendingPatch).length) return;
  const patch = pendingPatch; pendingPatch = {};
  try {
    const updated = await (await api('PATCH', `/calendars/${cal.id}`, patch)).json();
    cal.updatedAt = updated.updatedAt;
    setSaveState('Saved');
  } catch (e) { setSaveState('Not saved'); toast(e.message, true); }
}

/* ---------- generate ---------- */
async function generate() {
  if (generating) return;
  generating = true; refreshGenerate();
  try {
    await flushSave();
    const res = await api('POST', `/calendars/${cal.id}/generate`);
    const blob = await res.blob();
    const name = /filename="([^"]+)"/.exec(res.headers.get('content-disposition') ?? '')?.[1] ?? `calendar-${cal.year}.pdf`;
    const a = h('a', { href: URL.createObjectURL(blob), download: name });
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 10000);
    const missing = Object.values(cal.images).filter((i) => !i).length;
    toast(missing ? `PDF ready. ${missing} month${missing > 1 ? 's have' : ' has'} no photo yet.` : 'PDF ready.');
  } catch (e) { toast(e.message, true); }
  generating = false; refreshGenerate();
}

function refreshGenerate() {
  document.querySelectorAll('.gen').forEach((b) => { b.disabled = generating; b.textContent = generating ? 'GENERATING…' : 'GENERATE'; });
}

/* ---------- boot ---------- */
async function route() {
  const m = /^#\/c\/([0-9a-f-]{36})$/.exec(location.hash);
  try { m ? await showEditor(m[1]) : await showLibrary(); } catch (e) { toast(e.message, true); }
}

async function boot() {
  try {
    const [defaults, formats, holidaySets] = await Promise.all(['/defaults', '/formats', '/holiday-sets'].map(async (u) => (await api('GET', u)).json()));
    meta = { defaults, formats, holidaySets };
  } catch (e) { app.textContent = `Could not reach the server: ${e.message}`; return; }
  window.addEventListener('hashchange', route);
  // Do not lose an edit made in the last half second before the tab closes.
  window.addEventListener('pagehide', () => {
    if (cal && Object.keys(pendingPatch).length) {
      fetch(`/api/calendars/${cal.id}`, { method: 'PATCH', keepalive: true, headers: { 'content-type': 'application/json' }, body: JSON.stringify(pendingPatch) });
    }
  });
  route();
}
boot();
