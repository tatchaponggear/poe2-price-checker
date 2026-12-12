'use strict';
/* global filterApi */
const $ = (id) => document.getElementById(id);
let state = null; // ข้อมูลจาก filter:load
let cfg = null; // ค่าตั้งค่าที่กำลังแก้
let view = null; // ผลจาก filter:preview (หมวด → ไอเทม)
let page = 'file';
let currentCat = null;
const openRows = new Set(); // `${cat}|${tierIdx}` ที่กางอยู่

const SIZE_NAMES = ['ใหญ่', 'กลาง', 'เล็ก'];
const BEAM_CSS = {
  Red: '#e5483f', Green: '#58c05a', Blue: '#4a7ee8', Brown: '#9a6b3c', White: '#f0f0f0', Yellow: '#f0d64a',
  Cyan: '#4fd3e0', Grey: '#9a9a9a', Orange: '#f0913a', Pink: '#f07ab8', Purple: '#a66ae0',
};

function el(tag, attrs = {}, ...children) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null) continue;
    if (k === 'class') e.className = v;
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (typeof v !== 'string') e[k] = v;
    else e.setAttribute(k, v);
  }
  for (const c of children) if (c != null) e.append(c);
  return e;
}

const hex = (c) => '#' + c.slice(0, 3).map((v) => v.toString(16).padStart(2, '0')).join('');
const fromHex = (h, a) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16)).concat([a]);
const cssRgba = (c) => `rgba(${c[0]},${c[1]},${c[2]},${(c[3] / 255).toFixed(2)})`;
const rates = () => (view && view.rates) || state.rates || {};

function fmt(n) {
  if (!isFinite(n)) return '-';
  if (n >= 1000) return Math.round(n).toLocaleString('en-US');
  if (n >= 100) return n.toFixed(0);
  if (n >= 10) return n.toFixed(1).replace(/\.0$/, '');
  return String(+n.toFixed(2));
}
function priceText(ex) {
  const r = rates().exPerDivine;
  if (r && ex >= r) return [`${fmt(ex / r)} div`, `${fmt(ex)} ex`];
  return [`${fmt(ex)} ex`, r ? `${fmt(ex / r)} div` : ''];
}

function select(options, value, onchange) {
  const s = el('select', { onchange: () => onchange(s.value) });
  for (const [v, label] of options) s.append(el('option', { value: String(v) }, label));
  s.value = String(value);
  return s;
}

function slider(min, max, value, onchange) {
  const val = el('span', { class: 'val' }, String(value));
  const r = el('input', { type: 'range' });
  r.min = min; r.max = max; r.value = value;
  r.addEventListener('input', () => { val.textContent = r.value; onchange(Number(r.value)); });
  return [r, val];
}

/** ป้ายชื่อไอเทมตามสไตล์ของขั้น (ใช้ดูคร่าว ๆ) */
function previewLabel(t, text, hidden, scale = 0.55) {
  const p = el('span', { class: 'preview' + (hidden ? ' off' : '') }, text);
  p.style.fontSize = `${Math.round(t.fontSize * scale)}px`;
  p.style.color = cssRgba(t.text);
  p.style.borderColor = t.border ? cssRgba(t.border) : 'transparent';
  p.style.background = t.bg ? cssRgba(t.bg) : 'transparent';
  p.style.boxShadow = t.beam && !hidden ? `0 -12px 16px -9px ${BEAM_CSS[t.beam]}` : 'none';
  p.title = text;
  return p;
}

// ---------- navigation ----------
function showPage(p, cat) {
  page = p;
  currentCat = cat || null;
  document.querySelectorAll('.page').forEach((s) => s.classList.toggle('active', s.id === `page-${p}`));
  document.querySelectorAll('.nav-item').forEach((b) => {
    b.classList.toggle('active', p === 'cat' ? b.dataset.cat === cat : b.dataset.page === p);
  });
  if (p === 'cat') renderCategory();
  if (p === 'styles') renderTiers();
  $('main').scrollTop = 0;
}

function renderNav() {
  const box = $('catNav');
  box.replaceChildren();
  for (const c of view.categories) {
    const top = c.items.find((i) => i.icon);
    box.append(el('button', {
      class: 'nav-item' + (page === 'cat' && currentCat === c.id ? ' active' : ''),
      'data-cat': c.id,
      onclick: () => showPage('cat', c.id),
    }, top ? el('img', { src: top.icon, alt: '' }) : null, el('span', {}, c.name),
    c.changed ? el('span', { class: 'chg' }, `${c.changed}✎`) : null,
    el('span', { class: 'n' }, String(c.count))));
  }
  const lg = view.league ? `ราคาลีก ${view.league}${view.fallback ? ' (ลีกใหม่ยังไม่มีข้อมูล)' : ''}` : 'ยังไม่มีข้อมูลราคา';
  $('leagueLine').textContent = lg;
}

async function refreshView() {
  readGeneral();
  view = await filterApi.preview(cfg);
  renderNav();
  if (page === 'cat') renderCategory();
}

// ---------- category page ----------
function tierRange(i) {
  const t = cfg.tiers[i];
  if (i === cfg.tiers.length - 1) return `ต่ำกว่า ${cfg.tiers[i - 1].min} ${cfg.tiers[i - 1].unit}`;
  return `≥ ${t.min} ${t.unit}`;
}

function renderCategory() {
  const c = view.categories.find((x) => x.id === currentCat);
  if (!c) { showPage('file'); return; }
  const top = c.items.find((i) => i.icon);
  $('catIcon').src = top ? top.icon : '';
  $('catIcon').style.visibility = top ? 'visible' : 'hidden';
  $('catTitle').textContent = c.name;
  $('catInfo').textContent = `${c.count} รายการ${c.changed ? ` · ปรับเอง ${c.changed}` : ''}`;
  const box = $('catTiers');
  box.replaceChildren();
  const hiddenTiers = cfg.categoryHidden[c.id] || [];

  cfg.tiers.forEach((t, i) => {
    const items = c.items.filter((it) => it.tier === i && it.override !== 'hide');
    const rowKey = `${c.id}|${i}`;
    const tierOn = t.show && !hiddenTiers.includes(t.id);
    const row = el('div', { class: 'trow' + (openRows.has(rowKey) ? ' open' : '') + (items.length ? '' : ' empty') });

    const check = el('input', { type: 'checkbox', checked: tierOn, disabled: !t.show,
      title: t.show ? 'แสดง/ซ่อนขั้นนี้ในหมวดนี้' : 'ขั้นนี้ถูกตั้งเป็นซ่อนในหน้าสไตล์ขั้นราคา',
      onclick: (e) => e.stopPropagation(),
      onchange: () => {
        const set = new Set(cfg.categoryHidden[c.id] || []);
        if (check.checked) set.delete(t.id); else set.add(t.id);
        if (set.size) cfg.categoryHidden[c.id] = [...set]; else delete cfg.categoryHidden[c.id];
        markDirty();
        refreshView();
      } });

    const icons = el('div', { class: 'icons' });
    items.filter((it) => it.icon).slice(0, 5).forEach((it) => icons.append(el('img', { src: it.icon, alt: '', title: it.label })));
    if (items.length > 5) icons.append(el('span', { class: 'more' }, `+${items.length - 5}`));
    if (!items.length) icons.append(el('span', { class: 'sub' }, 'ไม่มีของในขั้นนี้'));

    const sample = items[0] ? items[0].label : t.name;
    row.append(el('div', { class: 'trow-head', onclick: () => {
      if (openRows.has(rowKey)) openRows.delete(rowKey); else openRows.add(rowKey);
      row.classList.toggle('open');
    } },
    check,
    el('div', { class: 'tname' }, el('span', { class: 'badge' }, t.id), `${t.name}`),
    el('div', { class: 'trange' }, tierRange(i)),
    icons,
    el('div', { class: 'pv' }, previewLabel(t, sample, !tierOn, 0.5)),
    el('span', { class: 'chev' }, '›')));

    const list = el('div', { class: 'items' });
    if (!items.length) list.append(el('div', { class: 'noitems' }, 'ไม่มีของในขั้นนี้ ย้ายของมาขั้นนี้ได้จากแถวอื่น'));
    for (const it of items) list.append(itemRow(it));
    row.append(list);
    box.append(row);
  });

  // ของที่ถูกซ่อนเอง
  const hiddenItems = c.items.filter((it) => it.override === 'hide');
  if (hiddenItems.length) {
    const rowKey = `${c.id}|hide`;
    const row = el('div', { class: 'trow' + (openRows.has(rowKey) ? ' open' : '') });
    row.append(el('div', { class: 'trow-head', onclick: () => {
      if (openRows.has(rowKey)) openRows.delete(rowKey); else openRows.add(rowKey);
      row.classList.toggle('open');
    } }, el('span', {}, ''), el('div', { class: 'tname' }, 'ซ่อนเอง'), el('div', { class: 'trange' }, `${hiddenItems.length} รายการ`),
    el('div', {}), el('div', {}), el('span', { class: 'chev' }, '›')));
    const list = el('div', { class: 'items' });
    for (const it of hiddenItems) list.append(itemRow(it));
    row.append(list);
    box.append(row);
  }
}

function itemRow(it) {
  const [p1, p2] = priceText(it.price);
  const autoId = cfg.tiers[it.auto].id;
  const opts = [['', `อัตโนมัติ (ขั้น ${autoId})`]].concat(cfg.tiers.map((t) => [t.id, `ขั้น ${t.id} — ${t.name}`]), [['hide', 'ซ่อน']]);
  const sel = select(opts, it.override || '', (v) => {
    if (v) cfg.overrides[it.key] = v; else delete cfg.overrides[it.key];
    markDirty();
    refreshView();
  });
  return el('div', { class: 'item' + (it.override ? ' moved' : '') + (it.hidden ? ' is-hidden' : '') },
    it.icon ? el('img', { src: it.icon, alt: '' }) : el('span'),
    el('div', {}, el('div', { class: 'label' }, it.label),
      it.names ? el('div', { class: 'names' }, `ยูนีค: ${it.names.join(', ')}`) : null),
    el('div', { class: 'price' }, p1, el('small', {}, p2)),
    sel);
}

// ---------- tier style cards ----------
function renderTiers() {
  const box = $('tiers');
  box.replaceChildren();
  cfg.tiers.forEach((t, i) => box.append(tierCard(t, i)));
}

function tierCard(t, i) {
  const last = i === cfg.tiers.length - 1;
  const card = el('div', { class: 'tier' });
  const counts = view ? view.categories.reduce((n, c) => n + c.items.filter((it) => it.tier === i).length, 0) : 0;
  const sampleItem = view && view.categories.flatMap((c) => c.items).find((it) => it.tier === i);
  const sampleName = sampleItem ? sampleItem.label : ['Divine Orb', 'Chaos Orb', 'Greater Exalted Orb', 'Exalted Orb', 'Transmutation Shard'][i];
  const wrap = el('div', { class: 'preview-wrap' });
  const fx = el('span', { class: 'fx' });

  function update(dirty = true) {
    wrap.replaceChildren(previewLabel(t, sampleName, !t.show), fx);
    const bits = [];
    if (!t.show) bits.push('ซ่อน');
    else {
      if (t.customSound) bits.push(`🔊 ${t.customSound.file}`);
      else if (t.sound) bits.push(`🔊 ${t.sound.id}`);
      if (t.beam) bits.push(`ลำแสง ${t.beam}`);
      if (t.icon) bits.push(`ไอคอน ${t.icon.shape}`);
    }
    fx.textContent = bits.join(' · ');
    if (dirty) markDirty();
  }

  const nameInput = el('input', { type: 'text', value: t.name, oninput: (e) => { t.name = e.target.value; markDirty(); } });
  card.append(el('div', { class: 'tier-head' }, el('span', { class: 'badge' }, t.id), nameInput,
    el('span', { class: 'count' }, `${counts} รายการ`)));
  card.append(wrap);

  const g = el('div', { class: 'grid' });
  const row = (label, ...ctl) => g.append(el('span', {}, label), el('div', { class: 'ctl' }, ...ctl));

  if (last) {
    row('ราคา', el('span', { class: 'sub' }, `ต่ำกว่าขั้น ${cfg.tiers[i - 1].id} ทั้งหมด`));
  } else {
    const minIn = el('input', { type: 'number', min: '0', step: 'any', value: String(t.min) });
    const hint = el('span', { class: 'sub' });
    const syncHint = () => {
      const r = rates().exPerDivine;
      hint.textContent = !r ? '' : t.unit === 'div' ? `≈ ${fmt(t.min * r)} ex` : `≈ ${(t.min / r).toFixed(3)} div`;
    };
    minIn.addEventListener('input', () => { t.min = Math.max(0, Number(minIn.value) || 0); syncHint(); markDirty(); });
    minIn.addEventListener('change', refreshView);
    row('ราคาตั้งแต่', minIn, select([['ex', 'ex'], ['div', 'div']], t.unit, (v) => { t.unit = v; syncHint(); markDirty(); refreshView(); }), hint);
    syncHint();
  }

  row('การแสดง', select([['1', 'แสดง'], ['0', 'ซ่อนทั้งขั้น']], t.show ? '1' : '0', (v) => { t.show = v === '1'; update(); }));
  row('ขนาดฟอนต์', ...slider(18, 45, t.fontSize, (v) => { t.fontSize = v; update(); }));

  const textColor = el('input', { type: 'color', value: hex(t.text) });
  textColor.addEventListener('input', () => { t.text = fromHex(textColor.value, t.text[3]); update(); });
  row('สีตัวอักษร', textColor);

  const borderOn = el('input', { type: 'checkbox', checked: !!t.border });
  const borderColor = el('input', { type: 'color', value: hex(t.border || [255, 255, 255]), disabled: !t.border });
  const syncBorder = () => { t.border = borderOn.checked ? fromHex(borderColor.value, 255) : null; borderColor.disabled = !borderOn.checked; update(); };
  borderOn.addEventListener('change', syncBorder);
  borderColor.addEventListener('input', syncBorder);
  row('สีขอบ', borderOn, borderColor);

  const bgOn = el('input', { type: 'checkbox', checked: !!t.bg });
  const bgColor = el('input', { type: 'color', value: hex(t.bg || [0, 0, 0]), disabled: !t.bg });
  let bgAlpha = t.bg ? t.bg[3] : 220;
  const syncBg = () => {
    t.bg = bgOn.checked ? fromHex(bgColor.value, bgAlpha) : null;
    bgColor.disabled = alphaRange.disabled = !bgOn.checked;
    update();
  };
  const [alphaRange, alphaVal] = slider(0, 255, bgAlpha, (v) => { bgAlpha = v; syncBg(); });
  alphaRange.disabled = !t.bg;
  bgOn.addEventListener('change', syncBg);
  bgColor.addEventListener('input', syncBg);
  row('พื้นหลัง', bgOn, bgColor, el('span', { class: 'sub' }, 'ทึบ'), alphaRange, alphaVal);

  // เสียง: เสียงในเกม 1–16 หรือไฟล์ .mp3/.wav ในโฟลเดอร์ฟิลเตอร์
  const files = state.sounds || [];
  if (t.customSound && !files.includes(t.customSound.file)) files.push(t.customSound.file);
  const soundOpts = [['0', 'ไม่มีเสียง']]
    .concat(Array.from({ length: 16 }, (_, k) => [`g:${k + 1}`, `เสียงในเกม ${k + 1}`]))
    .concat(files.map((f) => [`f:${f}`, `ไฟล์: ${f}`]));
  const cur = t.customSound ? `f:${t.customSound.file}` : t.sound ? `g:${t.sound.id}` : '0';
  let vol = t.customSound ? t.customSound.volume : t.sound ? t.sound.volume : 200;
  const [volRange, volVal] = slider(0, 300, vol, (v) => {
    vol = v;
    if (t.sound) t.sound.volume = v;
    if (t.customSound) t.customSound.volume = v;
    update();
  });
  volRange.disabled = cur === '0';
  const soundSel = select(soundOpts, cur, (v) => {
    t.sound = v.startsWith('g:') ? { id: Number(v.slice(2)), volume: vol } : null;
    t.customSound = v.startsWith('f:') ? { file: v.slice(2), volume: vol } : null;
    volRange.disabled = v === '0';
    update();
  });
  soundSel.style.maxWidth = '190px';
  row('เสียง', soundSel, el('span', { class: 'sub' }, 'ดัง'), volRange, volVal);
  if (!files.length) {
    g.append(el('span', {}), el('div', { class: 'sub' }, 'วางไฟล์ .mp3 ในโฟลเดอร์ฟิลเตอร์ แล้วเปิดหน้านี้ใหม่ เพื่อเลือกเสียงของตัวเอง'));
  }

  row('ลำแสง', select([['', 'ไม่มี']].concat(state.beamColors.map((c) => [c, c])), t.beam || '', (v) => { t.beam = v || null; update(); }));

  const icon = t.icon ? { ...t.icon } : { size: 1, color: 'White', shape: 'Circle' };
  const iconOn = el('input', { type: 'checkbox', checked: !!t.icon });
  const iSize = select(SIZE_NAMES.map((n, k) => [k, n]), icon.size, (v) => { icon.size = Number(v); syncIcon(); });
  const iColor = select(state.beamColors.map((c) => [c, c]), icon.color, (v) => { icon.color = v; syncIcon(); });
  const iShape = select(state.iconShapes.map((c) => [c, c]), icon.shape, (v) => { icon.shape = v; syncIcon(); });
  const syncIcon = () => {
    t.icon = iconOn.checked ? { ...icon } : null;
    iSize.disabled = iColor.disabled = iShape.disabled = !iconOn.checked;
    update();
  };
  iconOn.addEventListener('change', syncIcon);
  iSize.disabled = iColor.disabled = iShape.disabled = !t.icon;
  row('ไอคอนแผนที่', iconOn, iSize, iColor, iShape);

  card.append(g);
  update(false);
  return card;
}

// ---------- general fields ----------
function fillGeneral() {
  $('autoUpdate').checked = cfg.autoUpdate;
  $('intervalMin').value = cfg.intervalMin;
  $('intervalMin').min = state.minInterval;
  $('intervalHint').textContent = `ขั้นต่ำ ${state.minInterval} นาที เพื่อไม่ให้เรียก poe2scout ถี่เกินไป`;
  $('fileName').value = cfg.fileName;
  $('outputDir').value = cfg.outputDir || state.defaultDir;
  $('includeUniques').checked = cfg.includeUniques;
  $('stackUpgrade').checked = cfg.stackUpgrade;
  $('hideNormalMagicGear').checked = cfg.hideNormalMagicGear;
  $('exclude').value = cfg.exclude.join('\n');
}

function readGeneral() {
  cfg.autoUpdate = $('autoUpdate').checked;
  cfg.intervalMin = Number($('intervalMin').value) || state.minInterval;
  cfg.fileName = $('fileName').value;
  cfg.includeUniques = $('includeUniques').checked;
  cfg.stackUpgrade = $('stackUpgrade').checked;
  cfg.hideNormalMagicGear = $('hideNormalMagicGear').checked;
  cfg.exclude = $('exclude').value.split('\n');
}

function renderStatus(s) {
  const box = $('status');
  box.replaceChildren();
  const time = (ms) => new Date(ms).toLocaleString('th-TH', { dateStyle: 'short', timeStyle: 'short' });
  if (s.error) box.append(el('div', { class: 'err' }, `สร้างไม่สำเร็จ: ${s.error}`));
  if (s.at) {
    box.append(el('div', { class: 'ok' }, `สร้างล่าสุด ${time(s.at)} → ${s.path}`));
    if (s.stats) {
      box.append(el('div', { class: 'sub' }, `${s.stats.bases} ไอเทม · ${s.stats.uniqueBases} base ยูนีค · ${s.stats.blocks} กฎ · ลีก ${s.league || '-'}${s.fallback ? ' (ลีกใหม่ยังไม่มีข้อมูล ใช้ราคาลีกล่าสุดแทน)' : ''}`));
    }
  } else if (!s.error) {
    box.append(el('div', { class: 'sub' }, 'ยังไม่ได้สร้างไฟล์ในรอบนี้'));
  }
  box.append(el('div', { class: 'sub' }, s.autoUpdate
    ? `อัปเดตอัตโนมัติทุก ${s.intervalMin} นาที${s.next ? ` · รอบถัดไปประมาณ ${time(s.next)}` : ''}`
    : 'ปิดการอัปเดตอัตโนมัติ (กดปุ่มด้านล่างเพื่อสร้างเอง)'));
}

let dirty = false;
function markDirty() {
  dirty = true;
  $('saved').textContent = 'ยังไม่ได้บันทึก';
  $('saved').style.color = 'var(--warn)';
}

async function save(run) {
  readGeneral();
  const r = await filterApi.save(cfg);
  cfg = r.config;
  dirty = false;
  $('saved').textContent = 'บันทึกแล้ว';
  $('saved').style.color = '';
  fillGeneral();
  state.status = r.status;
  if (run) {
    $('saveRun').disabled = true;
    $('saveRun').textContent = 'กำลังสร้าง...';
    try {
      state.status = await filterApi.run();
    } finally {
      $('saveRun').disabled = false;
      $('saveRun').textContent = 'บันทึกและสร้างฟิลเตอร์ตอนนี้';
    }
    $('saved').textContent = state.status.error ? '' : 'สร้างฟิลเตอร์แล้ว';
  }
  renderStatus(state.status);
  await refreshView();
}

async function init() {
  state = await filterApi.load();
  state.sounds = await filterApi.sounds();
  cfg = structuredClone(state.config);
  fillGeneral();
  renderStatus(state.status);
  view = await filterApi.preview(cfg);
  renderNav();
  document.querySelectorAll('.nav-item[data-page]').forEach((b) => b.addEventListener('click', () => showPage(b.dataset.page)));
  showPage('file');
  dirty = false;
  $('saved').textContent = '';

  for (const id of ['autoUpdate', 'intervalMin', 'fileName', 'includeUniques', 'stackUpgrade', 'hideNormalMagicGear', 'exclude']) {
    $(id).addEventListener('input', markDirty);
  }
  for (const id of ['includeUniques', 'exclude']) $(id).addEventListener('change', refreshView);
  $('pickDir').addEventListener('click', async () => {
    const d = await filterApi.pickDir();
    if (d) { cfg.outputDir = d; $('outputDir').value = d; markDirty(); }
  });
  $('resetDir').addEventListener('click', () => { cfg.outputDir = null; $('outputDir').value = state.defaultDir; markDirty(); });
  $('openDir').addEventListener('click', () => filterApi.openDir());
  $('save').addEventListener('click', () => save(false));
  $('saveRun').addEventListener('click', () => save(true));
  $('catReset').addEventListener('click', () => {
    const c = view.categories.find((x) => x.id === currentCat);
    if (!c) return;
    for (const it of c.items) delete cfg.overrides[it.key];
    delete cfg.categoryHidden[c.id];
    markDirty();
    refreshView();
  });
  $('reset').addEventListener('click', () => {
    const keep = { outputDir: cfg.outputDir, fileName: cfg.fileName, autoUpdate: cfg.autoUpdate, intervalMin: cfg.intervalMin };
    cfg = { ...structuredClone(state.defaults), ...keep };
    fillGeneral();
    markDirty();
    refreshView().then(() => { if (page === 'styles') renderTiers(); });
  });
  filterApi.onStatus((s) => { state.status = s; renderStatus(s); });
  filterApi.onData(() => refreshView()); // ราคาโหลดเสร็จ/อัปเดต
}

init();
