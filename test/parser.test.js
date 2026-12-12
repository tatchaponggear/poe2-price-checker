'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { parseItem } = require('../src/parser');

const fx = (name) => fs.readFileSync(path.join(__dirname, 'fixtures', name), 'utf8');

test('currency with stack size', () => {
  const it = parseItem(fx('divine.txt'));
  assert.equal(it.itemClass, 'Stackable Currency');
  assert.equal(it.rarity, 'Currency');
  assert.equal(it.baseType, 'Divine Orb');
  assert.equal(it.name, null);
  assert.equal(it.stackSize, 3);
  assert.equal(it.maxStack, 20);
  assert.equal(it.lookupName, 'Divine Orb');
});

test('Windows CRLF line endings and thousands separators', () => {
  const it = parseItem(fx('chaos_crlf.txt'));
  assert.equal(it.baseType, 'Chaos Orb');
  assert.equal(it.stackSize, 1234);
  assert.equal(it.maxStack, 5000);
});

test('identified unique, advanced mod text', () => {
  const it = parseItem(fx('unique.txt'));
  assert.equal(it.rarity, 'Unique');
  assert.equal(it.name, 'Igniferis');
  assert.equal(it.baseType, 'Crimson Amulet');
  assert.equal(it.identified, true);
  assert.equal(it.corrupted, true);
  assert.equal(it.itemLevel, 72);
  assert.equal(it.lookupName, 'Igniferis Crimson Amulet');
});

test('unidentified unique only has base type', () => {
  const it = parseItem(fx('unique_unid.txt'));
  assert.equal(it.name, null);
  assert.equal(it.baseType, 'Crimson Amulet');
  assert.equal(it.identified, false);
  assert.equal(it.lookupName, 'Crimson Amulet');
});

test('rare item', () => {
  const it = parseItem(fx('rare.txt'));
  assert.equal(it.rarity, 'Rare');
  assert.equal(it.name, 'Doom Shell');
  assert.equal(it.baseType, 'Vaal Cuirass');
  assert.equal(it.quality, 20);
  assert.equal(it.itemLevel, 80);
  assert.equal(it.gemLevel, null, 'Requires: Level is not a gem level');
});

test('uncut gem uses level in lookup name', () => {
  const it = parseItem(fx('uncut_gem.txt'));
  assert.equal(it.gemLevel, 19);
  assert.equal(it.lookupName, 'Uncut Skill Gem (Level 19)');
});

test('magic waystone maps to tier', () => {
  const it = parseItem(fx('waystone.txt'));
  assert.equal(it.rarity, 'Magic');
  assert.equal(it.waystoneTier, 15);
  assert.equal(it.lookupName, 'Waystone (Tier 15)');
});

test('non-item text returns null', () => {
  assert.equal(parseItem(fx('not_item.txt')), null);
  assert.equal(parseItem(''), null);
  assert.equal(parseItem(null), null);
  assert.equal(parseItem('Rarity: Rare'), null);
});
