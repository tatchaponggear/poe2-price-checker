'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { planMoves, priceMap, tierFor, normalizeFbConfig, DEFAULT_FB_CONFIG } = require('../src/fb/plan');

const div = 350;
const th = DEFAULT_FB_CONFIG.thresholds;

test('tierFor uses thresholds top-down', () => {
  assert.equal(tierFor(400, th, div), 'S');
  assert.equal(tierFor(150, th, div), 'A');
  assert.equal(tierFor(20, th, div), 'B');
  assert.equal(tierFor(5, th, div), 'C');
  assert.equal(tierFor(1, th, div), 'D');
  assert.equal(tierFor(0.1, th, div), 'E');
  assert.equal(tierFor(400, th, 0), 'A', 'no divine rate → div thresholds disabled');
});

test('planMoves only moves items whose tier changed, skips unpriced', () => {
  const current = { S: ['Divine Orb', 'Albino Rhoa Feather'], A: ['Fracturing Orb'], B: ['Chaos Orb'], C: ['Exalted Orb'], E: ['Orb of Transmutation'] };
  const prices = priceMap([
    { Text: 'Divine Orb', CurrentPrice: 352 },
    { Text: 'Fracturing Orb', CurrentPrice: 3347 },
    { Text: 'Chaos Orb', CurrentPrice: 137 },
    { Text: 'Exalted Orb', CurrentPrice: 1 },
    { Text: 'Orb of Transmutation', CurrentPrice: 0.2 },
    { Text: 'Igniferis Crimson Amulet', Name: 'Igniferis', Type: 'Crimson Amulet', CurrentPrice: 999 },
  ]);
  const r = planMoves(current, prices, {}, div);
  assert.deepEqual(r.moves.map((m) => `${m.name}:${m.from}>${m.to}`), ['Fracturing Orb:A>S', 'Chaos Orb:B>A', 'Exalted Orb:C>D']);
  assert.deepEqual(r.unpriced, ['Albino Rhoa Feather']);
  assert.equal(r.kept, 2);
  assert.ok(!prices.has('Igniferis Crimson Amulet'));
});

test('normalizeFbConfig validates url, interval and thresholds', () => {
  const c = normalizeFbConfig({ url: 'https://evil.example/x', intervalMin: 5, thresholds: [{ tier: 'S', min: 3, unit: 'div' }, { tier: 'A', min: -1 }] });
  assert.equal(c.url, DEFAULT_FB_CONFIG.url);
  assert.equal(c.intervalMin, 30);
  assert.equal(c.thresholds[0].min, 3);
  assert.equal(c.thresholds[1].min, 100);
  assert.equal(normalizeFbConfig({ url: 'https://www.filterblade.xyz/?state=abc&game=Poe2' }).url, 'https://www.filterblade.xyz/?state=abc&game=Poe2');
});

test('normalizeFbConfig keeps only known sections in fixed order', () => {
  const c = normalizeFbConfig({ sections: ['Socketables', 'Uniques', 'Currency'] });
  assert.deepEqual(c.sections, ['Currency', 'Socketables']);
  assert.deepEqual(normalizeFbConfig({ sections: ['Nope'] }).sections, ['Currency']);
});

test('planMoves never touches items listed in several tiers (stack-size tiering)', () => {
  const current = { S: ['Simulacrum Splinter'], A: ['Simulacrum Splinter'], B: ['Simulacrum Splinter', 'Chaos Orb'] };
  const r = planMoves(current, new Map([['Simulacrum Splinter', 20], ['Chaos Orb', 137]]), {}, 350);
  assert.deepEqual(r.multi, ['Simulacrum Splinter']);
  assert.deepEqual(r.moves.map((m) => m.name), ['Chaos Orb']);
});

test('normalizeFbConfig filterName and sync default on', () => {
  const c = normalizeFbConfig({ filterName: '  Gear  ' });
  assert.equal(c.filterName, 'Gear');
  assert.equal(c.sync, true);
  assert.equal(normalizeFbConfig({ sync: false }).sync, false);
});
