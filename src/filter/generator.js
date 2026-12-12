'use strict';
// สร้างไฟล์ .filter ของ PoE2 จากราคา poe2scout (กฎเขียนขึ้นเองทั้งหมด ไม่ได้อิงฟิลเตอร์ของคนอื่น)
// เกมใช้กฎข้อแรกที่ตรงกับไอเทม จึงเรียงจากขั้นแพงสุดลงไป

const { normalizeConfig } = require('./config');

// ชื่อที่ไม่ใช่ BaseType จริงในเกม (เช่น "Waystone (Tier 5)", "Uncut Skill Gem (Level 3)",
// "Zarokh's Reliquary Key: Temporalis") ถ้าใส่ลงไป เกมจะแจ้ง error และไม่โหลดทั้งไฟล์
function isSafeBaseType(name) {
  return typeof name === 'string' && name.length > 0 && name.length < 80 && !/[():"\r\n]/.test(name);
}

// ชื่อของ poe2scout ที่มีเลขต่อท้าย แปลงเป็นเงื่อนไขของฟิลเตอร์แทน
function specialRule(text) {
  let m = /^Waystone \(Tier (\d{1,2})\)$/.exec(text);
  if (m) return { key: text, conditions: ['Class == "Waystones"', `WaystoneTier == ${Number(m[1])}`] };
  // Uncut Gem, Thaumaturgic Flux ฯลฯ: เลเวลของไอเทมพวกนี้คือ ItemLevel
  m = /^(.+?) \(Level (\d{1,2})\)$/.exec(text);
  if (m && isSafeBaseType(m[1])) return { key: text, conditions: [`BaseType == "${m[1]}"`, `ItemLevel == ${Number(m[2])}`] };
  return null;
}

const GEAR_CLASSES = [
  'Body Armours', 'Helmets', 'Gloves', 'Boots', 'Shields', 'Foci', 'Quivers', 'Amulets', 'Rings', 'Belts',
  'Bows', 'Crossbows', 'Wands', 'Staves', 'Sceptres', 'Quarterstaves', 'Spears', 'One Hand Maces', 'Two Hand Maces',
];

const MAX_STACK_UPGRADE = 40;

function thresholdEx(t, rates) {
  if (t.unit !== 'div') return t.min;
  // ไม่มีอัตรา div → ปิดขั้นนี้ไว้ก่อน ดีกว่าจัดทุกอย่างเป็นของแพง
  return rates.exPerDivine > 0 ? t.min * rates.exPerDivine : (t.min > 0 ? Infinity : 0);
}

/** หาขั้นของราคา (index ใน tiers) ใช้ขั้นสุดท้ายถ้าต่ำกว่าทุกขั้น */
function tierIndex(priceEx, mins) {
  for (let i = 0; i < mins.length; i++) if (priceEx >= mins[i]) return i;
  return mins.length - 1;
}

const q = (s) => `"${s}"`;
const rgba = (c) => c.join(' ');

function styleLines(t, hidden) {
  const out = [`    SetFontSize ${t.fontSize}`, `    SetTextColor ${rgba(t.text)}`];
  if (t.border) out.push(`    SetBorderColor ${rgba(t.border)}`);
  if (t.bg) out.push(`    SetBackgroundColor ${rgba(t.bg)}`);
  if (hidden) return out; // ของที่ซ่อนไม่ต้องมีเสียง/ลำแสง/ไอคอน
  if (t.customSound) out.push(`    CustomAlertSound "${t.customSound.file}" ${t.customSound.volume}`);
  else if (t.sound) out.push(`    PlayAlertSound ${t.sound.id} ${t.sound.volume}`);
  if (t.beam) out.push(`    PlayEffect ${t.beam}`);
  if (t.icon) out.push(`    MinimapIcon ${t.icon.size} ${t.icon.color} ${t.icon.shape}`);
  return out;
}

function block(t, comment, conditions, hidden) {
  const head = hidden ? 'Hide' : 'Show';
  return [`${head} # ${comment}`, ...conditions.map((c) => `    ${c}`), ...styleLines(t, hidden)].join('\n');
}

function chunk(list, n = 60) {
  const out = [];
  for (let i = 0; i < list.length; i += n) out.push(list.slice(i, i + n));
  return out;
}

const CATEGORY_NAMES = {
  currency: 'Currency', runes: 'Runes', essences: 'Essences', fragments: 'Fragments', breach: 'Breach',
  delirium: 'Delirium', ritual: 'Ritual / Omens', expedition: 'Expedition', ultimatum: 'Ultimatum', abyss: 'Abyss',
  vaal: 'Vaal', incursion: 'Incursion', verisium: 'Verisium', idol: 'Idols', talismans: 'Talismans',
  uncutgems: 'Uncut Gems', lineagesupportgems: 'Lineage Support Gems', waystones: 'Waystones', vaultkeys: 'Vault Keys',
  'u:accessory': 'ยูนีค: เครื่องประดับ', 'u:armour': 'ยูนีค: เกราะ', 'u:weapon': 'ยูนีค: อาวุธ', 'u:flask': 'ยูนีค: ขวดยา/ชาร์ม',
  'u:jewel': 'ยูนีค: Jewel', 'u:map': 'ยูนีค: Tablet', 'u:sanctum': 'ยูนีค: Sanctum',
};
const categoryName = (id) => CATEGORY_NAMES[id] || (id.startsWith('u:') ? `ยูนีค: ${id.slice(2)}` : id);

/**
 * จัดไอเทมแต่ละชิ้นเข้าขั้น (ใช้ทั้งตอนสร้างไฟล์และตอนแสดงในหน้าตั้งค่า)
 * @returns {{entries:Array<{key:string, kind:string, label:string, cat:string, price:number, icon:string|null,
 *   names?:string[], conditions:string[]|null, baseType:string|null, auto:number, tier:number, hidden:boolean, override:string|null}>,
 *   mins:number[], cfg:object}}
 */
function classify(items, rates, rawConfig) {
  const cfg = normalizeConfig(rawConfig);
  const tiers = cfg.tiers;
  const mins = tiers.map((t) => thresholdEx(t, rates));
  const ids = tiers.map((t) => t.id);
  const excluded = new Set(cfg.exclude.map((x) => x.toLowerCase()));
  const map = new Map();

  for (const it of items || []) {
    const price = Number(it && it.CurrentPrice);
    if (!it || !(price > 0) || typeof it.Text !== 'string') continue;
    if (it.Name && it.Type) {
      // ยูนีค: ฟิลเตอร์แยกยูนีคที่ base เดียวกันไม่ได้ จึงใช้ราคาสูงสุดของ base นั้น
      if (!cfg.includeUniques || !isSafeBaseType(it.Type) || excluded.has(it.Type.toLowerCase())) continue;
      const key = `u:${it.Type}`;
      const e = map.get(key) || { key, kind: 'unique', label: it.Type, cat: `u:${it.CategoryApiId || 'other'}`,
        price: 0, icon: null, names: [], conditions: null, baseType: it.Type };
      e.names.push(it.Name);
      if (price > e.price) { e.price = price; e.icon = it.IconUrl || e.icon; }
      map.set(key, e);
      continue;
    }
    if (excluded.has(it.Text.toLowerCase())) continue;
    const sp = specialRule(it.Text);
    if (!sp && !isSafeBaseType(it.Text)) continue;
    const key = `b:${it.Text}`;
    const prev = map.get(key);
    if (prev && prev.price >= price) continue;
    map.set(key, {
      key, kind: sp ? 'special' : 'base', label: it.Text, cat: it.CategoryApiId || 'other', price,
      icon: it.IconUrl || null, conditions: sp ? sp.conditions : null, baseType: sp ? null : it.Text,
    });
  }

  const entries = [...map.values()];
  for (const e of entries) {
    e.auto = tierIndex(e.price, mins);
    const ov = cfg.overrides[e.key] || null;
    e.override = ov;
    e.tier = ov && ov !== 'hide' ? ids.indexOf(ov) : e.auto;
    const catHidden = (cfg.categoryHidden[e.cat] || []).includes(ids[e.tier]);
    e.hidden = ov === 'hide' || !tiers[e.tier].show || catHidden;
    if (e.names) e.names.sort();
  }
  entries.sort((a, b) => b.price - a.price);
  return { entries, mins, cfg };
}

/** สรุปเป็นหมวด → ขั้น สำหรับหน้าตั้งค่า */
function summarize(items, rates, rawConfig) {
  const { entries, mins, cfg } = classify(items, rates, rawConfig);
  const cats = new Map();
  for (const e of entries) {
    if (!cats.has(e.cat)) cats.set(e.cat, { id: e.cat, name: categoryName(e.cat), count: 0, changed: 0, items: [] });
    const c = cats.get(e.cat);
    c.count++;
    if (e.override) c.changed++;
    c.items.push({ key: e.key, label: e.label, price: e.price, icon: e.icon, names: e.names || null,
      auto: e.auto, tier: e.tier, hidden: e.hidden, override: e.override });
  }
  const order = Object.keys(CATEGORY_NAMES);
  const list = [...cats.values()].sort((a, b) => {
    const ia = order.indexOf(a.id); const ib = order.indexOf(b.id);
    return (ia < 0 ? 999 : ia) - (ib < 0 ? 999 : ib) || a.name.localeCompare(b.name);
  });
  return { categories: list, mins, categoryHidden: cfg.categoryHidden };
}

/**
 * @param {Array} items ผลจาก poe2scout /Items (ราคาเป็น ex)
 * @param {{exPerDivine:number, exPerChaos:number}} rates
 * @param {object} rawConfig
 * @param {{league?:string, generatedAt?:Date, fallback?:boolean}} meta
 * @returns {{text:string, stats:{bases:number, uniqueBases:number, blocks:number, perTier:object}}}
 */
function generateFilter(items, rates, rawConfig, meta = {}) {
  const { entries, mins, cfg } = classify(items, rates, rawConfig);
  const tiers = cfg.tiers;

  // กองใหญ่ที่มูลค่ารวมถึงขั้นที่สูงกว่าหนึ่งขั้น (เฉพาะไอเทมที่ไม่ได้ย้ายขั้นเอง)
  const stackUps = tiers.map(() => new Map()); // tier -> (stackSize -> [baseType])
  if (cfg.stackUpgrade) {
    for (const e of entries) {
      if (e.kind !== 'base' || e.override || e.hidden) continue;
      const up = e.tier - 1;
      if (up < 0 || !(mins[up] > 0) || !isFinite(mins[up])) continue;
      if (!tiers[up].show || (cfg.categoryHidden[e.cat] || []).includes(tiers[up].id)) continue;
      const n = Math.ceil(mins[up] / e.price);
      if (n >= 2 && n <= MAX_STACK_UPGRADE) {
        if (!stackUps[up].has(n)) stackUps[up].set(n, []);
        stackUps[up].get(n).push(e.baseType);
      }
    }
  }

  const blocks = [];
  tiers.forEach((t, i) => {
    const label = `ขั้น ${t.id} (${t.name})`;
    const inTier = entries.filter((e) => e.tier === i);
    for (const hidden of [false, true]) {
      const group = inTier.filter((e) => e.hidden === hidden);
      const tag = hidden ? ' ซ่อน' : '';
      const uniques = group.filter((e) => e.kind === 'unique').map((e) => e.baseType).sort();
      for (const names of chunk(uniques)) {
        blocks.push(block(t, `${label} ยูนีค${tag}`, ['Rarity Unique', `BaseType == ${names.map(q).join(' ')}`], hidden));
      }
      const specials = group.filter((e) => e.kind === 'special')
        .sort((a, b) => a.label.localeCompare(b.label, 'en', { numeric: true }));
      for (const e of specials) blocks.push(block(t, `${label} ${e.label}${tag}`, e.conditions, hidden));
      if (!hidden) {
        const stacks = [...stackUps[i].entries()].sort((a, b) => a[0] - b[0]);
        for (const [n, names] of stacks) {
          for (const part of chunk(names.sort())) {
            blocks.push(block(t, `${label} กอง ${n}+`, [`StackSize >= ${n}`, `BaseType == ${part.map(q).join(' ')}`], false));
          }
        }
      }
      const bases = group.filter((e) => e.kind === 'base').map((e) => e.baseType).sort();
      for (const names of chunk(bases)) blocks.push(block(t, `${label}${tag}`, [`BaseType == ${names.map(q).join(' ')}`], hidden));
    }
  });

  if (cfg.hideNormalMagicGear) {
    blocks.push([
      'Hide # ซ่อนอุปกรณ์ขาว/ฟ้า',
      '    Rarity Normal Magic',
      `    Class == ${GEAR_CLASSES.map(q).join(' ')}`,
    ].join('\n'));
  }

  const when = (meta.generatedAt || new Date()).toISOString();
  const rateLine = rates.exPerDivine ? `1 div = ${Math.round(rates.exPerDivine)} ex` : 'ไม่มีอัตราแลกเปลี่ยน';
  const header = [
    '# PoE2 Price Checker — ลูทฟิลเตอร์จากราคา poe2scout.com',
    `# ลีก: ${meta.league || '-'}${meta.fallback ? ' (ลีกใหม่ยังไม่มีข้อมูล ใช้ราคาลีกล่าสุดแทน)' : ''}`,
    `# สร้างเมื่อ: ${when} · ${rateLine}`,
    '# ไฟล์นี้ถูกเขียนทับทุกครั้งที่อัปเดต ให้แก้การตั้งค่าในโปรแกรมแทนการแก้ไฟล์',
    "# This product isn't affiliated with or endorsed by Grinding Gear Games in any way.",
    '# ไอเทมที่ไม่ตรงกฎข้อไหนเลย เกมจะแสดงตามปกติ',
    '',
  ].join('\n');

  const perTier = {};
  tiers.forEach((t, i) => {
    const inTier = entries.filter((e) => e.tier === i);
    const nonU = inTier.filter((e) => e.kind !== 'unique');
    perTier[t.id] = {
      bases: nonU.length,
      uniques: inTier.length - nonU.length,
      hidden: inTier.filter((e) => e.hidden).length,
      sample: (nonU[0] || inTier[0] || {}).label || null,
    };
  });
  const uniqueCount = entries.filter((e) => e.kind === 'unique').length;

  return {
    text: header + '\n' + blocks.join('\n\n') + '\n',
    stats: { bases: entries.length - uniqueCount, uniqueBases: uniqueCount, blocks: blocks.length, perTier },
  };
}

module.exports = { generateFilter, classify, summarize, categoryName, isSafeBaseType, tierIndex, GEAR_CLASSES };
