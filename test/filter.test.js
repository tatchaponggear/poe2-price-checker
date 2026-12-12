'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { generateFilter, isSafeBaseType, tierIndex } = require('../src/filter/generator');
const { normalizeConfig, DEFAULT_CONFIG } = require('../src/filter/config');
const { writeFilterFile, defaultFilterDir } = require('../src/filter/writer');

const rates = { exPerDivine: 350, exPerChaos: 137 };
const items = [
  { Text: 'Divine Orb', CurrentPrice: 350 },
  { Text: 'Chaos Orb', CurrentPrice: 137 },
  { Text: 'Exalted Orb', CurrentPrice: 1 },
  { Text: 'Orb of Alchemy', CurrentPrice: 2 },
  { Text: 'Breach Splinter', CurrentPrice: 0.05 },
  { Text: 'Unpriced Thing', CurrentPrice: 0 },
  { Text: 'Waystone (Tier 15)', CurrentPrice: 3 },
  { Text: "Zarokh's Reliquary Key: Temporalis", CurrentPrice: 900 },
  { Text: 'Igniferis Crimson Amulet', Name: 'Igniferis', Type: 'Crimson Amulet', CurrentPrice: 1 },
  { Text: 'Idol of Uldurn Crimson Amulet', Name: 'Idol of Uldurn', Type: 'Crimson Amulet', CurrentPrice: 80 },
  { Text: 'Voices Sapphire', Name: 'Voices', Type: 'Sapphire', CurrentPrice: 9000 },
];

const blockWith = (text, needle) => text.split('\n\n').find((b) => b.includes(needle) && !b.includes('StackSize'));

test('unsafe names are skipped', () => {
  assert.equal(isSafeBaseType('Divine Orb'), true);
  assert.equal(isSafeBaseType('Waystone (Tier 15)'), false);
  assert.equal(isSafeBaseType("Zarokh's Reliquary Key: Temporalis"), false);
  assert.equal(isSafeBaseType('a"b'), false);
  const { text } = generateFilter(items, rates, DEFAULT_CONFIG);
  assert.ok(!text.includes('BaseType == "Waystone (Tier'));
  assert.ok(!text.includes('Temporalis'));
  assert.ok(!text.includes('Unpriced Thing'));
});

test('waystones and uncut gems use tier/level conditions', () => {
  const more = [...items,
    { Text: 'Uncut Skill Gem (Level 19)', CurrentPrice: 400 },
    { Text: 'Uncut Support Gem (Level 2)', CurrentPrice: 0.1 },
    { Text: 'Thaumaturgic Flux (Level 20)', CurrentPrice: 30 }];
  const { text } = generateFilter(more, rates, DEFAULT_CONFIG);
  const w = text.split('\n\n').find((b) => b.includes('WaystoneTier == 15'));
  assert.match(w, /^Show # ขั้น C .*Waystone \(Tier 15\)\n    Class == "Waystones"\n    WaystoneTier == 15\n/);
  const g = text.split('\n\n').find((b) => b.includes('ItemLevel == 19'));
  assert.match(g, /^Show # ขั้น A .*\n    BaseType == "Uncut Skill Gem"\n    ItemLevel == 19\n/);
  assert.match(text.split('\n\n').find((b) => b.includes('ItemLevel == 2\n')), /^Show # ขั้น D/);
  assert.match(text, /BaseType == "Thaumaturgic Flux"\n    ItemLevel == 20\n/);
});

test('tiers by price, highest first', () => {
  const { text, stats } = generateFilter(items, rates, DEFAULT_CONFIG, { league: 'Test' });
  assert.match(blockWith(text, '"Divine Orb"'), /^Show # ขั้น A/);
  assert.match(blockWith(text, '"Divine Orb"'), /PlayAlertSound 1 250/);
  assert.match(blockWith(text, 'BaseType == "Chaos Orb"'), /^Show # ขั้น B/);
  assert.match(blockWith(text, 'BaseType == "Breach Splinter" "Exalted Orb" "Orb of Alchemy"'), /^Show # ขั้น D/);
  assert.match(blockWith(text, '"Sapphire"'), /PlayAlertSound 6 300/);
  assert.ok(text.indexOf('ขั้น S') < text.indexOf('ขั้น A'));
  assert.ok(text.indexOf('ขั้น C') < text.indexOf('ขั้น D'));
  assert.equal(stats.bases, 6);
  assert.match(text, /# ลีก: Test/);
});

test('uniques use the highest price of their base', () => {
  const { text } = generateFilter(items, rates, DEFAULT_CONFIG);
  const b = blockWith(text, '"Crimson Amulet"');
  assert.match(b, /^Show # ขั้น B .*ยูนีค/);
  assert.match(b, /Rarity Unique/);
  assert.match(blockWith(text, '"Sapphire"'), /^Show # ขั้น S/);
  const off = generateFilter(items, rates, { ...DEFAULT_CONFIG, includeUniques: false });
  assert.ok(!off.text.includes('Crimson Amulet'));
});

test('stack upgrade: big stacks reach the next tier', () => {
  const { text } = generateFilter(items, rates, DEFAULT_CONFIG);
  // Exalted 1 ex, ขั้น C เริ่ม 3 ex → กอง 3 ขึ้นไป; Splinter 0.05 → ต้อง 60 กอง เกิน 40 จึงไม่ใส่
  const b = text.split('\n\n').find((x) => x.includes('StackSize >= 3') && x.includes('"Exalted Orb"'));
  assert.ok(b);
  assert.match(b, /^Show # ขั้น C .*กอง 3\+/);
  assert.match(b, /"Exalted Orb"/);
  assert.ok(!text.includes('StackSize >= 60'));
  // stack block must come before the normal D block
  assert.ok(text.indexOf(b) < text.indexOf('ขั้น D'));
  const off = generateFilter(items, rates, { ...DEFAULT_CONFIG, stackUpgrade: false });
  assert.ok(!off.text.includes('StackSize'));
});

test('hidden tier: Hide block without sound or beam', () => {
  const cfg = normalizeConfig(DEFAULT_CONFIG);
  cfg.tiers[4].show = false;
  cfg.tiers[4].sound = { id: 3, volume: 100 };
  const { text } = generateFilter(items, rates, cfg);
  const b = blockWith(text, '"Breach Splinter"');
  assert.match(b, /^Hide # ขั้น D/);
  assert.ok(!/PlayAlertSound|PlayEffect|MinimapIcon/.test(b));
});

test('styles are written and clamped', () => {
  const cfg = normalizeConfig({
    tiers: [{ id: 'S', fontSize: 99, text: [300, -5, 10], border: null, bg: null, sound: null, beam: 'Nope', icon: null }],
  });
  const s = cfg.tiers[0];
  assert.equal(s.fontSize, 45);
  assert.deepEqual(s.text, [255, 0, 10, 255]);
  assert.equal(s.border, null);
  assert.equal(s.beam, null);
  const { text } = generateFilter(items, rates, cfg);
  const b = blockWith(text, '"Sapphire"'); // ขั้น S (≥ 5 div)
  assert.match(b, /SetFontSize 45/);
  assert.match(b, /SetTextColor 255 0 10 255/);
  assert.ok(!/SetBorderColor|SetBackgroundColor|PlayAlertSound|PlayEffect|MinimapIcon/.test(b));
});

test('config: interval minimum, filename sanitised', () => {
  const c = normalizeConfig({ intervalMin: 1, fileName: 'my:bad/name.filter' });
  assert.equal(c.intervalMin, 15);
  assert.equal(c.fileName, 'mybadname');
  assert.equal(normalizeConfig({}).tiers.length, 5);
});

test('missing divine rate does not push everything to S', () => {
  // ขั้น S/A ตั้งเป็น div → ปิดไว้ ของแพงตกไปขั้น B (≥ 20 ex)
  const { text } = generateFilter(items, { exPerDivine: 0, exPerChaos: 0 }, DEFAULT_CONFIG);
  assert.match(blockWith(text, '"Divine Orb"'), /^Show # ขั้น B/);
  assert.ok(!text.includes('ขั้น S'));
});

test('hide normal/magic gear option', () => {
  const { text } = generateFilter(items, rates, { ...DEFAULT_CONFIG, hideNormalMagicGear: true });
  assert.match(text, /Hide # ซ่อนอุปกรณ์ขาว\/ฟ้า\n    Rarity Normal Magic\n    Class == "Body Armours"/);
});

test('exclude list removes names', () => {
  const { text } = generateFilter(items, rates, { ...DEFAULT_CONFIG, exclude: 'chaos orb\nSapphire' });
  assert.ok(!text.includes('"Chaos Orb"'));
  assert.ok(!text.includes('"Sapphire"'));
  assert.ok(text.includes('"Divine Orb"'));
});

test('tierIndex', () => {
  assert.equal(tierIndex(500, [350, 50, 5, 1, 0]), 0);
  assert.equal(tierIndex(0.1, [350, 50, 5, 1, 0]), 4);
});

test('writer writes atomically into folder', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pc-filter-'));
  const target = writeFilterFile(path.join(dir, 'sub'), 'Test', 'Show\n');
  assert.equal(fs.readFileSync(target, 'utf8'), 'Show\n');
  assert.ok(!fs.existsSync(target + '.tmp'));
  assert.equal(defaultFilterDir('/Docs'), path.join('/Docs', 'My Games', 'Path of Exile 2'));
  fs.rmSync(dir, { recursive: true });
});

const { summarize } = require('../src/filter/generator');
const catItems = [
  { Text: 'Divine Orb', CategoryApiId: 'currency', CurrentPrice: 350 },
  { Text: 'Orb of Alchemy', CategoryApiId: 'currency', CurrentPrice: 2 },
  { Text: 'Lesser Iron Rune', CategoryApiId: 'runes', CurrentPrice: 2 },
  { Text: 'Igniferis Crimson Amulet', Name: 'Igniferis', Type: 'Crimson Amulet', CategoryApiId: 'accessory', CurrentPrice: 1 },
  { Text: 'Idol of Uldurn Crimson Amulet', Name: 'Idol of Uldurn', Type: 'Crimson Amulet', CategoryApiId: 'accessory', CurrentPrice: 80 },
];

test('per-item override moves item to another tier or hides it', () => {
  const cfg = { ...DEFAULT_CONFIG, overrides: { 'b:Orb of Alchemy': 'S', 'b:Divine Orb': 'hide', 'u:Crimson Amulet': 'D' } };
  const { text } = generateFilter(catItems, rates, cfg);
  assert.match(blockWith(text, '"Orb of Alchemy"'), /^Show # ขั้น S/);
  assert.match(blockWith(text, '"Divine Orb"'), /^Hide # ขั้น A .*ซ่อน/);
  assert.match(blockWith(text, '"Crimson Amulet"'), /^Show # ขั้น D .*ยูนีค/);
});

test('category tier hide only affects that category', () => {
  const cfg = { ...DEFAULT_CONFIG, categoryHidden: { runes: ['D'] } };
  const { text } = generateFilter(catItems, rates, cfg);
  assert.match(blockWith(text, '"Lesser Iron Rune"'), /^Hide # ขั้น D/);
  assert.match(blockWith(text, '"Orb of Alchemy"'), /^Show # ขั้น D/);
});

test('summarize groups by category with tiers and change counts', () => {
  const s = summarize(catItems, rates, { ...DEFAULT_CONFIG, overrides: { 'b:Orb of Alchemy': 'B' } });
  assert.deepEqual(s.categories.map((c) => c.id), ['currency', 'runes', 'u:accessory']);
  const cur = s.categories[0];
  assert.equal(cur.count, 2);
  assert.equal(cur.changed, 1);
  const alch = cur.items.find((i) => i.label === 'Orb of Alchemy');
  assert.equal(alch.auto, 4);
  assert.equal(alch.tier, 2);
  const amulet = s.categories[2].items[0];
  assert.deepEqual(amulet.names, ['Idol of Uldurn', 'Igniferis']);
  assert.equal(amulet.price, 80);
});

test('config drops invalid overrides', () => {
  const c = normalizeConfig({ overrides: { a: 'S', b: 'X', c: 'hide' }, categoryHidden: { runes: ['D', 'Z'], x: 'no' } });
  assert.deepEqual(c.overrides, { a: 'S', c: 'hide' });
  assert.deepEqual(c.categoryHidden, { runes: ['D'] });
});

test('config keeps default units when nothing saved', () => {
  const c = normalizeConfig({});
  assert.deepEqual(c.tiers.map((t) => `${t.min} ${t.unit}`), ['5 div', '1 div', '20 ex', '3 ex', '0 ex']);
  assert.equal(normalizeConfig({ tiers: [{ id: 'S', unit: 'ex' }] }).tiers[0].unit, 'ex');
});

test('custom mp3 sound per tier replaces game sound', () => {
  const cfg = normalizeConfig({ tiers: [{ id: 'S', customSound: { file: 'นาคม 1.mp3', volume: 250 } }, { id: 'A', customSound: { file: '../evil.mp3' } }] });
  assert.deepEqual(cfg.tiers[0].customSound, { file: 'นาคม 1.mp3', volume: 250 });
  assert.equal(cfg.tiers[1].customSound, null);
  const { text } = generateFilter(items, rates, cfg);
  const b = blockWith(text, '"Sapphire"');
  assert.match(b, /CustomAlertSound "นาคม 1\.mp3" 250/);
  assert.ok(!/PlayAlertSound/.test(b));
});
