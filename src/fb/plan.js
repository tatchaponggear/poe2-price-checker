'use strict';
// คำนวณว่าต้องย้ายของชิ้นไหนบน FilterBlade จากขั้นไหนไปขั้นไหน ตามราคา poe2scout
// (pure function ไม่แตะหน้าเว็บ เพื่อให้เทสได้)

const FB_TIERS = ['S', 'A', 'B', 'C', 'D', 'E'];

// หมวดบน FilterBlade ที่มีขั้น S–E แบบรายชื่อ BaseType (ตรวจจากหน้า Customize ของ PoE2)
// Uniques ใช้ขั้นคนละแบบ (B+C, High Variety) จึงยังไม่รองรับ
// Splinters จัดขั้นตามจำนวนกอง (ชื่อเดียวกันอยู่ทุกขั้น) และ Wombgifts ไม่มีราคา จึงไม่รวม
const FB_SECTIONS = ['Currency', 'Socketables', 'Map Fragments & Tablets', 'New & Undiscovered Items'];

// เกณฑ์เริ่มต้นของแต่ละขั้น (ขั้นสุดท้ายคือที่เหลือทั้งหมด)
const DEFAULT_FB_CONFIG = {
  enabled: false, // อัปเดตอัตโนมัติตามเวลา
  intervalMin: 60,
  url: 'https://www.filterblade.xyz/?game=Poe2',
  sections: ['Currency'],
  thresholds: [
    { tier: 'S', min: 1, unit: 'div' },
    { tier: 'A', min: 100, unit: 'ex' },
    { tier: 'B', min: 15, unit: 'ex' },
    { tier: 'C', min: 3, unit: 'ex' },
    { tier: 'D', min: 0.5, unit: 'ex' },
  ],
  filterName: '', // ชื่อฟิลเตอร์ที่เซฟไว้ใน My Filters บน FilterBlade
  sync: true, // เซฟและ Upload once เข้าบัญชี PoE หลังย้ายเสร็จ
  allowOldLeague: false, // ใช้ราคาลีกเก่าได้ไหม (ปกติไม่ควร)
};

function normalizeFbConfig(c) {
  c = c || {};
  const d = DEFAULT_FB_CONFIG;
  const th = d.thresholds.map((def) => {
    const t = (Array.isArray(c.thresholds) ? c.thresholds : []).find((x) => x && x.tier === def.tier) || {};
    const min = Number(t.min);
    return { tier: def.tier, min: Number.isFinite(min) && min >= 0 ? min : def.min, unit: t.unit === 'div' || t.unit === 'ex' ? t.unit : def.unit };
  });
  const url = typeof c.url === 'string' && /^https:\/\/(www\.)?filterblade\.xyz\//.test(c.url.trim()) ? c.url.trim() : d.url;
  const sections = FB_SECTIONS.filter((n) => (Array.isArray(c.sections) ? c.sections : d.sections).includes(n));
  const interval = Math.round(Number(c.intervalMin));
  return {
    enabled: !!c.enabled,
    intervalMin: Number.isFinite(interval) ? Math.min(1440, Math.max(30, interval)) : d.intervalMin,
    url,
    sections: sections.length ? sections : d.sections,
    thresholds: th,
    filterName: typeof c.filterName === 'string' ? c.filterName.trim().slice(0, 100) : '',
    sync: c.sync === undefined ? d.sync : !!c.sync,
    testUnsaved: !!c.testUnsaved,
    allowOldLeague: !!c.allowOldLeague,
  };
}

function tierFor(priceEx, thresholds, exPerDivine) {
  for (const t of thresholds) {
    const min = t.unit === 'div' ? (exPerDivine > 0 ? t.min * exPerDivine : Infinity) : t.min;
    if (priceEx >= min) return t.tier;
  }
  return FB_TIERS[FB_TIERS.length - 1];
}

/**
 * @param {Record<string,string[]>} current ของในแต่ละขั้นบนหน้าเว็บ เช่น { S: ['Divine Orb'], B: ['Chaos Orb'] }
 * @param {Map<string,number>|Record<string,number>} prices ราคา (ex) ตามชื่อ
 * @returns {{moves:Array<{name:string, from:string, to:string, price:number}>, unpriced:string[], kept:number}}
 */
function planMoves(current, prices, cfg, exPerDivine) {
  const c = normalizeFbConfig(cfg);
  const get = (n) => (prices instanceof Map ? prices.get(n) : prices[n]);
  const moves = [];
  const unpriced = [];
  const multi = [];
  let kept = 0;
  // ของที่อยู่หลายขั้นพร้อมกัน (เช่นแยกตามจำนวนกอง) ห้ามย้าย ไม่งั้นกฎเดิมจะหาย
  const seen = new Map();
  for (const t of FB_TIERS) for (const n of current[t] || []) seen.set(n, (seen.get(n) || 0) + 1);
  for (const from of FB_TIERS) {
    for (const name of current[from] || []) {
      if (seen.get(name) > 1) { if (!multi.includes(name)) multi.push(name); continue; }
      const price = Number(get(name));
      if (!(price > 0)) { unpriced.push(name); continue; }
      const to = tierFor(price, c.thresholds, exPerDivine);
      if (to === from) kept++;
      else moves.push({ name, from, to, price });
    }
  }
  moves.sort((a, b) => b.price - a.price);
  return { moves, unpriced, kept, multi };
}

/** ราคาจาก poe2scout เป็น Map ชื่อ → ex (ไม่รวมยูนีค ซึ่งชื่อบน FilterBlade เป็น base type) */
function priceMap(items) {
  const m = new Map();
  for (const it of items || []) {
    if (!it || it.Name || typeof it.Text !== 'string') continue;
    const p = Number(it.CurrentPrice);
    if (p > 0) m.set(it.Text, Math.max(m.get(it.Text) || 0, p));
  }
  return m;
}

module.exports = { FB_TIERS, FB_SECTIONS, DEFAULT_FB_CONFIG, normalizeFbConfig, tierFor, planMoves, priceMap };
