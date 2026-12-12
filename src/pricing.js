'use strict';
// ส่วนคำนวณราคาแบบ pure (ไม่มี network) เพื่อให้เทสได้ง่าย
// ราคาจาก poe2scout เป็นหน่วย Exalted Orb

/**
 * สร้างดัชนีค้นหาจากผลลัพธ์ GET /poe2/Leagues/{league}/Items
 * @param {Array} items
 */
function buildIndex(items) {
  const byText = new Map();
  const uniquesByBase = new Map();
  for (const it of items || []) {
    if (!it || !it.Text) continue;
    byText.set(it.Text.toLowerCase(), it);
    if (it.Name && it.Type) {
      const key = it.Type.toLowerCase();
      if (!uniquesByBase.has(key)) uniquesByBase.set(key, []);
      uniquesByBase.get(key).push(it);
    }
  }
  return { byText, uniquesByBase, size: byText.size };
}

/**
 * @param {object} league ข้อมูลลีกจาก GET /poe2/Leagues
 * @returns {{exPerDivine:number, exPerChaos:number}}
 */
function ratesFromLeague(league) {
  const exPerDivine = Number(league && league.DivinePrice) || 0;
  const chaosPerDivine = Number(league && league.ChaosDivinePrice) || 0;
  return {
    exPerDivine,
    exPerChaos: exPerDivine && chaosPerDivine ? exPerDivine / chaosPerDivine : 0,
  };
}

/**
 * หาไอเทมที่ตรงกับ parsed item
 * @returns {{kind:'exact', entry:object} | {kind:'candidates', entries:object[]} | {kind:'none', reason:string}}
 */
function lookup(index, item) {
  if (!item) return { kind: 'none', reason: 'not-item' };
  const exact = index.byText.get(item.lookupName.toLowerCase());
  if (exact) return { kind: 'exact', entry: exact };

  if (item.rarity === 'Unique') {
    // ยูนีคยังไม่ identify จะเห็นแค่ base type → แสดงยูนีคทุกตัวของ base นั้น
    const list = index.uniquesByBase.get(item.baseType.toLowerCase());
    if (list && list.length) {
      if (item.name) {
        const byName = list.find((e) => e.Name.toLowerCase() === item.name.toLowerCase());
        if (byName) return { kind: 'exact', entry: byName };
      }
      const sorted = [...list].sort((a, b) => (b.CurrentPrice || 0) - (a.CurrentPrice || 0));
      return { kind: 'candidates', entries: sorted };
    }
    return { kind: 'none', reason: 'unique-not-listed' };
  }
  if (item.rarity === 'Rare' || item.rarity === 'Magic' || item.rarity === 'Normal') {
    return { kind: 'none', reason: 'needs-trade' };
  }
  return { kind: 'none', reason: 'not-listed' };
}

/** แปลงราคา (หน่วย ex) เป็น ex / chaos / divine */
function convert(priceEx, rates) {
  const p = Number(priceEx) || 0;
  return {
    exalted: p,
    chaos: rates.exPerChaos ? p / rates.exPerChaos : null,
    divine: rates.exPerDivine ? p / rates.exPerDivine : null,
  };
}

function fmt(n) {
  if (n == null || !isFinite(n)) return '-';
  if (n === 0) return '0';
  const abs = Math.abs(n);
  if (abs >= 1000) return Math.round(n).toLocaleString('en-US');
  if (abs >= 100) return n.toFixed(0);
  if (abs >= 10) return n.toFixed(1).replace(/\.0$/, '');
  if (abs >= 0.01) return n.toFixed(2).replace(/\.?0+$/, '');
  return n.toPrecision(2);
}

/** เลือกหน่วยหลักที่อ่านง่าย: ≥ 1 divine แสดงเป็น divine, ไม่งั้นเป็น exalted */
function primaryLabel(priceEx, rates) {
  const c = convert(priceEx, rates);
  if (c.divine != null && c.divine >= 1) return `${fmt(c.divine)} div`;
  return `${fmt(c.exalted)} ex`;
}

/**
 * เลือกลีกที่จะใช้: ถ้าผู้ใช้ตั้งชื่อลีกไว้ใช้ตามนั้น,
 * ไม่งั้นใช้ลีก IsCurrent ที่ไม่ใช่ HC, ถ้าไม่มีใช้ลีก softcore อันแรกในรายการ (ล่าสุด)
 */
function pickLeague(leagues, preferred) {
  if (!Array.isArray(leagues) || leagues.length === 0) return null;
  if (preferred && preferred !== 'auto') {
    const p = leagues.find((l) => l.Value === preferred);
    if (p) return { league: p, fallback: false };
  }
  const sc = leagues.filter((l) => !/^HC |Hardcore/.test(l.Value));
  const current = sc.find((l) => l.IsCurrent) || leagues.find((l) => l.IsCurrent);
  if (current) return { league: current, fallback: false };
  const temp = sc.find((l) => l.Value !== 'Standard') || sc[0] || leagues[0];
  return { league: temp, fallback: true };
}

module.exports = { buildIndex, ratesFromLeague, lookup, convert, fmt, primaryLabel, pickLeague };
