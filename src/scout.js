'use strict';
// ดึงข้อมูลราคาจาก poe2scout (https://api.poe2scout.com/swagger)
// เรียกแค่ 2 request ต่อรอบ (รายการลีก + ราคาทุกไอเทม) และ cache ไว้ 15 นาที

const { buildIndex, ratesFromLeague, pickLeague } = require('./pricing');

const API = 'https://api.poe2scout.com';
const USER_AGENT = 'poe2-price-checker/0.1 (desktop overlay)';
const REFRESH_MS = 15 * 60 * 1000;
const MIN_GAP_MS = 60 * 1000; // กันกดรีเฟรชถี่เกินไป

async function getJson(url) {
  const res = await fetch(url, { headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' } });
  if (res.status === 429) {
    const wait = res.headers.get('retry-after');
    throw new Error(`poe2scout rate limited${wait ? `, retry after ${wait}s` : ''}`);
  }
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
  return res.json();
}

class PriceStore {
  constructor({ getPreferredLeague, onUpdate } = {}) {
    this.getPreferredLeague = getPreferredLeague || (() => 'auto');
    this.onUpdate = onUpdate || (() => {});
    this.leagues = [];
    this.league = null;
    this.fallback = false;
    this.items = [];
    this.index = buildIndex([]);
    this.rates = { exPerDivine: 0, exPerChaos: 0 };
    this.updatedAt = 0;
    this.lastAttempt = 0;
    this.error = null;
    this.timer = null;
    this.inflight = null;
  }

  start() {
    this.refresh(true);
    this.timer = setInterval(() => this.refresh(true), REFRESH_MS);
  }

  stop() {
    clearInterval(this.timer);
  }

  refresh(force = false) {
    if (this.inflight) return this.inflight;
    if (!force && Date.now() - this.lastAttempt < MIN_GAP_MS) return Promise.resolve();
    this.lastAttempt = Date.now();
    this.inflight = this._load()
      .catch((err) => {
        this.error = err.message;
      })
      .finally(() => {
        this.inflight = null;
        this.onUpdate(this.status());
      });
    return this.inflight;
  }

  async _load() {
    const leagues = await getJson(`${API}/poe2/Leagues`);
    const picked = pickLeague(leagues, this.getPreferredLeague());
    if (!picked) throw new Error('poe2scout ไม่มีรายชื่อลีก');
    const name = picked.league.Value;
    const items = await getJson(`${API}/poe2/Leagues/${encodeURIComponent(name)}/Items`);
    this.leagues = leagues;
    this.league = picked.league;
    this.fallback = picked.fallback;
    this.items = Array.isArray(items) ? items : [];
    this.index = buildIndex(this.items);
    this.rates = ratesFromLeague(picked.league);
    this.updatedAt = Date.now();
    this.error = null;
  }

  status() {
    return {
      league: this.league ? this.league.Value : null,
      fallback: this.fallback,
      itemCount: this.index.size,
      updatedAt: this.updatedAt,
      error: this.error,
      leagues: this.leagues.map((l) => l.Value),
    };
  }
}

module.exports = { PriceStore, USER_AGENT };
