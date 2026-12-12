'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { parseItem } = require('../src/parser');
const P = require('../src/pricing');

const fxDir = path.join(__dirname, 'fixtures');
const items = JSON.parse(fs.readFileSync(path.join(fxDir, 'scout_items_sample.json'), 'utf8'));
const index = P.buildIndex(items);
const league = { Value: 'Runes of Aldur', IsCurrent: false, DivinePrice: 352.6931495317268, ChaosDivinePrice: 2.574402551326473 };
const rates = P.ratesFromLeague(league);
const parse = (f) => parseItem(fs.readFileSync(path.join(fxDir, f), 'utf8'));

test('rates: chaos price in ex matches Chaos Orb listing (~137 ex)', () => {
  assert.ok(Math.abs(rates.exPerChaos - 137) < 0.5);
  assert.ok(Math.abs(rates.exPerDivine - 352.69) < 0.01);
});

test('currency lookup is exact and converts', () => {
  const r = P.lookup(index, parse('divine.txt'));
  assert.equal(r.kind, 'exact');
  const c = P.convert(r.entry.CurrentPrice, rates);
  assert.ok(Math.abs(c.divine - 1) < 1e-9);
  assert.equal(P.primaryLabel(r.entry.CurrentPrice, rates), '1 div');
});

test('unique lookup by name + base', () => {
  const r = P.lookup(index, parse('unique.txt'));
  assert.equal(r.kind, 'exact');
  assert.equal(r.entry.Name, 'Igniferis');
});

test('unidentified unique returns candidates sorted by price', () => {
  const r = P.lookup(index, parse('unique_unid.txt'));
  assert.equal(r.kind, 'candidates');
  assert.equal(r.entries.length, 2);
  assert.ok(r.entries[0].CurrentPrice >= r.entries[1].CurrentPrice);
});

test('gem and waystone lookups', () => {
  assert.equal(P.lookup(index, parse('uncut_gem.txt')).kind, 'exact');
  assert.equal(P.lookup(index, parse('waystone.txt')).kind, 'exact');
});

test('rare needs trade search', () => {
  assert.deepEqual(P.lookup(index, parse('rare.txt')), { kind: 'none', reason: 'needs-trade' });
});

test('fmt', () => {
  assert.equal(P.fmt(0), '0');
  assert.equal(P.fmt(1.5), '1.5');
  assert.equal(P.fmt(12.34), '12.3');
  assert.equal(P.fmt(352.69), '353');
  assert.equal(P.fmt(162554.5), '162,555');
  assert.equal(P.fmt(null), '-');
});

test('pickLeague prefers current softcore, falls back to newest temp league', () => {
  const leagues = [
    { Value: 'Runes of Aldur', IsCurrent: false },
    { Value: 'HC Runes of Aldur', IsCurrent: false },
    { Value: 'Standard', IsCurrent: false },
  ];
  assert.deepEqual(P.pickLeague(leagues, 'auto'), { league: leagues[0], fallback: true });
  const withNew = [{ Value: 'Conquerors of Wraeclast', IsCurrent: true }, { Value: 'HC Conquerors of Wraeclast', IsCurrent: true }, ...leagues];
  assert.equal(P.pickLeague(withNew, 'auto').league.Value, 'Conquerors of Wraeclast');
  assert.equal(P.pickLeague(withNew, 'auto').fallback, false);
  assert.equal(P.pickLeague(withNew, 'Standard').league.Value, 'Standard');
  assert.equal(P.pickLeague([], 'auto'), null);
});
