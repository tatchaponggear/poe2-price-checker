'use strict';
const $ = (id) => document.getElementById(id);
const el = (tag, attrs = {}, ...kids) => {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'class') e.className = v; else if (k.startsWith('on')) e.addEventListener(k.slice(2), v); else e.setAttribute(k, v);
  }
  e.append(...kids);
  return e;
};
let data = null;

function fmtTime(ms) {
  return ms ? new Date(ms).toLocaleString('th-TH', { hour: '2-digit', minute: '2-digit', day: 'numeric', month: 'short' }) : '-';
}

function render() {
  const c = data.config;
  $('mode').textContent = data.active
    ? `กำลังใช้แบบบอต FilterBlade · ราคาลีก ${data.league || '-'}${data.fallback ? ' (ลีกใหม่ยังไม่มีข้อมูล บอตจะรอ)' : ''}`
    : 'ตอนนี้ใช้แบบฟิลเตอร์ของโปรแกรมอยู่ บอตจะไม่รันตามเวลาจนกว่าจะเลือกแบบนี้ (กดอัปเดตเองได้)';
  $('mode').className = 'statusline' + (data.fallback || !data.active ? ' warn' : '');

  $('sections').replaceChildren(...data.sections.map((n) => el('label', {},
    Object.assign(el('input', { type: 'checkbox', 'data-sec': n }), { checked: c.sections.includes(n) }), n)));

  const rate = data.exPerDivine;
  $('thresholds').replaceChildren(...c.thresholds.map((t) => {
    const approx = el('span', { class: 'sub' });
    const num = Object.assign(el('input', { type: 'number', min: '0', step: 'any', 'data-tier': t.tier }), { value: t.min });
    const unit = el('select', { 'data-unit': t.tier }, el('option', { value: 'ex' }, 'ex'), el('option', { value: 'div' }, 'div'));
    unit.value = t.unit;
    const upd = () => {
      approx.textContent = unit.value === 'div' && rate ? `≈ ${Math.round(Number(num.value) * rate).toLocaleString()} ex` : '';
    };
    num.addEventListener('input', upd);
    unit.addEventListener('change', upd);
    upd();
    return el('tr', {}, el('td', {}, el('span', { class: 'badge' }, t.tier)), el('td', {}, 'ตั้งแต่'), el('td', {}, num), el('td', {}, unit), el('td', {}, approx));
  }), el('tr', {}, el('td', {}, el('span', { class: 'badge' }, 'E')), el('td', { colspan: '4', class: 'sub' }, 'ที่เหลือทั้งหมด')));

  $('filterName').value = c.filterName;
  $('sync').checked = c.sync;
  $('enabled').checked = c.enabled;
  $('intervalMin').value = c.intervalMin;
  renderStatus(data.status);
}

function renderStatus(s) {
  const st = $('status');
  if (s.running) { st.textContent = 'กำลังทำงาน...'; st.className = 'warn'; }
  else if (s.error) { st.textContent = `ผิดพลาด: ${s.error}`; st.className = 'err'; }
  else if (s.at) { st.textContent = `ย้าย ${s.moves} ชิ้น เมื่อ ${fmtTime(s.at)}${s.next ? ` · รอบถัดไป ${fmtTime(s.next)}` : ''}`; st.className = 'ok'; }
  else { st.textContent = 'ยังไม่ได้รัน'; st.className = 'sub'; }
  $('log').textContent = (s.log || []).join('\n');
  $('log').scrollTop = $('log').scrollHeight;
  $('run').disabled = !!s.running;
}

function collect() {
  return {
    ...data.config,
    sections: [...document.querySelectorAll('[data-sec]')].filter((i) => i.checked).map((i) => i.dataset.sec),
    thresholds: data.config.thresholds.map((t) => ({
      tier: t.tier,
      min: Number(document.querySelector(`[data-tier="${t.tier}"]`).value),
      unit: document.querySelector(`[data-unit="${t.tier}"]`).value,
    })),
    filterName: $('filterName').value,
    sync: $('sync').checked,
    enabled: $('enabled').checked,
    intervalMin: Number($('intervalMin').value),
  };
}

async function save() {
  const r = await appApi.fbSave(collect());
  data = { ...data, ...r };
  render();
}

$('save').addEventListener('click', save);
$('run').addEventListener('click', async () => { await save(); appApi.fbRun(); });
$('show').addEventListener('click', () => appApi.fbShow());
appApi.onFbStatus((s) => { if (data) { data.status = s; renderStatus(s); } });
appApi.onState(async () => { data = await appApi.fbLoad(); render(); });
appApi.fbLoad().then((d) => { data = d; render(); });
