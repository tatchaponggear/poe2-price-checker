'use strict';
// แปลงข้อความที่ PoE2 คัดลอกลงคลิปบอร์ด (Ctrl+C / Ctrl+Alt+C บนไอเทม) เป็นอ็อบเจกต์
// รองรับ client ภาษาอังกฤษ

const SEPARATOR = /^-{4,}$/;

function splitSections(text) {
  const lines = text.replace(/\r\n?/g, '\n').split('\n').map((l) => l.trim());
  const sections = [[]];
  for (const line of lines) {
    if (SEPARATOR.test(line)) sections.push([]);
    else if (line !== '') sections[sections.length - 1].push(line);
  }
  return sections.filter((s) => s.length > 0);
}

// ตัดคำอธิบาย mod แบบ advanced ({ Prefix Modifier ... }) ออก
function cleanLine(line) {
  return line.replace(/\s*\{[^}]*\}\s*/g, ' ').trim();
}

function findValue(sections, label) {
  const prefix = label + ':';
  for (const s of sections) {
    for (const line of s) {
      if (line.startsWith(prefix)) return line.slice(prefix.length).trim();
    }
  }
  return null;
}

function hasLine(sections, value) {
  return sections.some((s) => s.some((l) => l === value));
}

function toInt(str) {
  if (str == null) return null;
  const m = String(str).replace(/[,\s ]/g, '').match(/-?\d+/);
  return m ? parseInt(m[0], 10) : null;
}

/**
 * @param {string} text ข้อความจากคลิปบอร์ด
 * @returns {null | {
 *   itemClass: string|null, rarity: string, name: string|null, baseType: string,
 *   stackSize: number, maxStack: number|null, identified: boolean, corrupted: boolean,
 *   itemLevel: number|null, gemLevel: number|null, waystoneTier: number|null,
 *   quality: number|null, lookupName: string
 * }} คืน null ถ้าไม่ใช่ข้อความไอเทม PoE
 */
function parseItem(text) {
  if (typeof text !== 'string') return null;
  const sections = splitSections(text);
  if (sections.length === 0) return null;
  const header = sections[0].map(cleanLine);

  let i = 0;
  let itemClass = null;
  if (header[i] && header[i].startsWith('Item Class:')) {
    itemClass = header[i].slice('Item Class:'.length).trim();
    i++;
  }
  if (!header[i] || !header[i].startsWith('Rarity:')) return null;
  const rarity = header[i].slice('Rarity:'.length).trim();
  i++;
  const nameLines = header.slice(i);
  if (nameLines.length === 0) return null;

  const identified = !hasLine(sections, 'Unidentified');
  let name = null;
  let baseType;
  if ((rarity === 'Unique' || rarity === 'Rare') && nameLines.length >= 2) {
    name = nameLines[0];
    baseType = nameLines[1];
  } else {
    baseType = nameLines[nameLines.length - 1];
  }

  let stackSize = 1;
  let maxStack = null;
  const stack = findValue(sections, 'Stack Size');
  if (stack) {
    const [cur, max] = stack.split('/');
    stackSize = toInt(cur) || 1;
    maxStack = toInt(max);
  }

  const levelRaw = findValue(sections, 'Level');
  const gemLevel = levelRaw != null ? toInt(levelRaw) : null;
  let waystoneTier = toInt(findValue(sections, 'Waystone Tier'));
  const tierInName = baseType.match(/^Waystone \(Tier (\d+)\)$/);
  if (tierInName) waystoneTier = parseInt(tierInName[1], 10);

  const item = {
    itemClass,
    rarity,
    name,
    baseType,
    stackSize,
    maxStack,
    identified,
    corrupted: hasLine(sections, 'Corrupted'),
    itemLevel: toInt(findValue(sections, 'Item Level')),
    gemLevel,
    waystoneTier,
    quality: toInt(findValue(sections, 'Quality')),
    lookupName: baseType,
  };
  item.lookupName = buildLookupName(item);
  return item;
}

// ชื่อที่ใช้ค้นในตารางราคา (ตรงกับฟิลด์ Text ของ poe2scout)
function buildLookupName(item) {
  if (item.rarity === 'Unique' && item.name) return `${item.name} ${item.baseType}`;
  if (/^Uncut (Skill|Support|Spirit) Gem$/.test(item.baseType) && item.gemLevel) {
    return `${item.baseType} (Level ${item.gemLevel})`;
  }
  if (item.waystoneTier && (item.itemClass === 'Waystones' || /Waystone/.test(item.baseType))) {
    return `Waystone (Tier ${item.waystoneTier})`;
  }
  return item.baseType;
}

module.exports = { parseItem, splitSections };
