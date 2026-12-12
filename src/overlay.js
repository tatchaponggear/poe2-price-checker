'use strict';
const card = document.getElementById('card');

function el(tag, attrs = {}, ...children) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'class') e.className = v;
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else e.setAttribute(k, v);
  }
  for (const c of children) if (c != null) e.append(c);
  return e;
}

function ago(ms) {
  if (!ms) return '';
  const m = Math.round((Date.now() - ms) / 60000);
  return m < 1 ? 'เพิ่งอัปเดต' : `อัปเดต ${m} นาทีที่แล้ว`;
}

function render(d) {
  card.replaceChildren();
  const it = d.item;
  const rarityClass = it ? (it.itemClass && /Gem/.test(it.itemClass) ? 'r-Gem' : `r-${it.rarity}`) : '';
  const title = it ? (it.name || it.baseType) : 'PoE2 Price Checker';
  const head = el('div', { class: 'head' },
    el('div', { class: `title ${rarityClass}` }, title),
    it && it.stackSize > 1 ? el('div', { class: 'sub' }, `x${it.stackSize}`) : null,
    el('span', { class: 'x', title: 'ปิด (Esc)', onclick: () => window.overlay.close() }, '✕'));
  card.append(head);
  if (it && it.name && it.rarity !== 'Currency') card.append(el('div', { class: 'sub' }, it.baseType));

  if (d.message) card.append(el('div', { class: 'msg' }, d.message));

  for (const l of d.lines || []) {
    const units = `${l.divine} div · ${l.exalted} ex · ${l.chaos} c`;
    card.append(el('div', { class: 'row' },
      l.icon ? el('img', { src: l.icon, alt: '' }) : null,
      el('div', { class: 'name' },
        el('div', {}, l.label),
        el('div', { class: 'units' }, units),
        l.stackTotal ? el('div', { class: 'units' }, `ทั้งกอง: ${l.stackTotal}`) : null),
      el('div', { class: 'price' }, l.main)));
  }

  if (d.fallback) card.append(el('div', { class: 'warn' }, `ลีกใหม่ยังไม่มีข้อมูลบน poe2scout — แสดงราคาจาก ${d.league} ไปก่อน`));
  if (d.error && d.updatedAt) card.append(el('div', { class: 'warn' }, `รีเฟรชล่าสุดล้มเหลว: ${d.error}`));

  card.append(el('div', { class: 'foot' },
    el('div', { class: 'sub' }, [d.league, ago(d.updatedAt), 'poe2scout'].filter(Boolean).join(' · ')),
    d.tradeUrl ? el('button', { onclick: () => window.overlay.open(d.tradeUrl) }, 'เปิดหน้าเทรด') : null));

  requestAnimationFrame(() => window.overlay.resize(card.getBoundingClientRect().height + 4));
}

window.overlay.onShow(render);
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') window.overlay.close(); });
document.addEventListener('mouseenter', () => window.overlay.hover(true));
document.addEventListener('mouseleave', () => window.overlay.hover(false));
