'use strict';
// ค่าตั้งต้นและการตรวจค่าของตัวสร้างลูทฟิลเตอร์
// ขอบเขตค่าตามที่เกมรองรับ: ฟอนต์ 18–45, สี 0–255, เสียง 1–16 ระดับเสียง 0–300

const BEAM_COLORS = ['Red', 'Green', 'Blue', 'Brown', 'White', 'Yellow', 'Cyan', 'Grey', 'Orange', 'Pink', 'Purple'];
const ICON_SHAPES = ['Circle', 'Diamond', 'Hexagon', 'Square', 'Star', 'Triangle', 'Cross', 'Moon', 'Raindrop', 'Kite', 'Pentagon', 'UpsideDownHouse'];

const DEFAULT_TIERS = [
  {
    id: 'S', name: 'แพงมาก', min: 5, unit: 'div', show: true, fontSize: 45,
    text: [255, 0, 0, 255], border: [255, 0, 0, 255], bg: [255, 255, 255, 255],
    sound: { id: 6, volume: 300 }, beam: 'Red', icon: { size: 0, color: 'Red', shape: 'Star' },
  },
  {
    id: 'A', name: 'แพง', min: 1, unit: 'div', show: true, fontSize: 42,
    text: [255, 255, 255, 255], border: [255, 255, 255, 255], bg: [200, 40, 40, 255],
    sound: { id: 1, volume: 250 }, beam: 'Orange', icon: { size: 1, color: 'Orange', shape: 'Diamond' },
  },
  {
    id: 'B', name: 'ดี', min: 20, unit: 'ex', show: true, fontSize: 38,
    text: [255, 220, 120, 255], border: [255, 220, 120, 255], bg: [45, 35, 10, 240],
    sound: { id: 2, volume: 200 }, beam: 'Yellow', icon: { size: 2, color: 'Yellow', shape: 'Circle' },
  },
  {
    id: 'C', name: 'พอใช้', min: 3, unit: 'ex', show: true, fontSize: 34,
    text: [220, 220, 220, 255], border: [120, 120, 120, 255], bg: [20, 20, 20, 220],
    sound: null, beam: null, icon: null,
  },
  {
    id: 'D', name: 'ถูก', min: 0, unit: 'ex', show: true, fontSize: 28,
    text: [170, 170, 170, 255], border: null, bg: [0, 0, 0, 180],
    sound: null, beam: null, icon: null,
  },
];

const DEFAULT_CONFIG = {
  autoUpdate: false,
  intervalMin: 30,
  outputDir: null, // null = Documents\My Games\Path of Exile 2
  fileName: 'PoE2-PriceChecker',
  includeUniques: true,
  stackUpgrade: true, // กองใหญ่ที่มูลค่ารวมถึงขั้นที่สูงกว่า จะได้สไตล์ขั้นนั้น
  hideNormalMagicGear: false,
  exclude: [], // ชื่อที่เกมแจ้งว่าไม่รู้จัก
  overrides: {}, // key ไอเทม -> 'S'..'D' หรือ 'hide' (ย้ายขั้นเอง)
  categoryHidden: {}, // หมวด -> ['D', ...] ขั้นที่ซ่อนในหมวดนั้น
  tiers: DEFAULT_TIERS,
};

const MIN_INTERVAL = 15; // ไม่ให้ถี่กว่าที่ poe2scout ควรถูกเรียก

const clampInt = (v, lo, hi, d) => {
  const n = Math.round(Number(v));
  return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d;
};

function color(c, d) {
  if (c === null) return null;
  if (!Array.isArray(c) || c.length < 3) return d;
  return [0, 1, 2, 3].map((i) => clampInt(c[i] == null ? 255 : c[i], 0, 255, 255));
}

function tier(t, d) {
  t = t || {};
  return {
    id: d.id,
    name: typeof t.name === 'string' && t.name.trim() ? t.name.trim().slice(0, 30) : d.name,
    min: Math.max(0, Number.isFinite(Number(t.min)) ? Number(t.min) : d.min),
    unit: t.unit === 'div' || t.unit === 'ex' ? t.unit : d.unit,
    show: t.show !== false,
    fontSize: clampInt(t.fontSize, 18, 45, d.fontSize),
    text: color(t.text, d.text) || d.text,
    border: color(t.border === undefined ? d.border : t.border, d.border),
    bg: color(t.bg === undefined ? d.bg : t.bg, d.bg),
    sound: t.sound === null ? null
      : t.sound && t.sound.id ? { id: clampInt(t.sound.id, 1, 16, 1), volume: clampInt(t.sound.volume, 0, 300, 200) }
        : t.sound === undefined ? d.sound : null,
    customSound: t.customSound && typeof t.customSound.file === 'string' && SOUND_FILE.test(t.customSound.file)
      ? { file: t.customSound.file, volume: clampInt(t.customSound.volume, 0, 300, 200) } : null,
    beam: t.beam === null ? null : BEAM_COLORS.includes(t.beam) ? t.beam : t.beam === undefined ? d.beam : null,
    icon: t.icon === null ? null
      : t.icon && BEAM_COLORS.includes(t.icon.color) && ICON_SHAPES.includes(t.icon.shape)
        ? { size: clampInt(t.icon.size, 0, 2, 1), color: t.icon.color, shape: t.icon.shape }
        : t.icon === undefined ? d.icon : null,
  };
}

// ไฟล์เสียงในโฟลเดอร์ฟิลเตอร์ (ชื่อไฟล์อย่างเดียว ห้ามมี path หรือเครื่องหมายคำพูด)
const SOUND_FILE = /^[^"\\/:*?<>|\r\n]{1,120}\.(mp3|wav)$/i;

const TIER_IDS = DEFAULT_TIERS.map((t) => t.id);

function cleanOverrides(o) {
  const out = {};
  if (!o || typeof o !== 'object') return out;
  for (const [k, v] of Object.entries(o).slice(0, 3000)) {
    if (typeof k === 'string' && k.length < 150 && (TIER_IDS.includes(v) || v === 'hide')) out[k] = v;
  }
  return out;
}

function cleanCategoryHidden(o) {
  const out = {};
  if (!o || typeof o !== 'object') return out;
  for (const [k, v] of Object.entries(o).slice(0, 200)) {
    if (typeof k !== 'string' || k.length > 60 || !Array.isArray(v)) continue;
    const ids = [...new Set(v.filter((x) => TIER_IDS.includes(x)))];
    if (ids.length) out[k] = ids;
  }
  return out;
}

/** คืนค่าตั้งค่าที่ถูกต้องเสมอ (เติมค่าที่ขาด, ตัดค่าที่เกินขอบเขต) */
function normalizeConfig(c) {
  c = c || {};
  const tiers = DEFAULT_TIERS.map((d) => tier((c.tiers || []).find((t) => t && t.id === d.id), d));
  const fileName = String(c.fileName || DEFAULT_CONFIG.fileName)
    .replace(/\.filter$/i, '')
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, '')
    .trim()
    .slice(0, 60) || DEFAULT_CONFIG.fileName;
  return {
    autoUpdate: !!c.autoUpdate,
    intervalMin: clampInt(c.intervalMin, MIN_INTERVAL, 24 * 60, DEFAULT_CONFIG.intervalMin),
    outputDir: typeof c.outputDir === 'string' && c.outputDir.trim() ? c.outputDir.trim() : null,
    fileName,
    includeUniques: c.includeUniques !== false,
    stackUpgrade: c.stackUpgrade !== false,
    hideNormalMagicGear: !!c.hideNormalMagicGear,
    exclude: (Array.isArray(c.exclude) ? c.exclude : String(c.exclude || '').split(/\r?\n/))
      .map((x) => String(x).trim()).filter(Boolean).slice(0, 500),
    overrides: cleanOverrides(c.overrides),
    categoryHidden: cleanCategoryHidden(c.categoryHidden),
    tiers,
  };
}

module.exports = { TIER_IDS, DEFAULT_CONFIG, DEFAULT_TIERS, BEAM_COLORS, ICON_SHAPES, MIN_INTERVAL, normalizeConfig };
