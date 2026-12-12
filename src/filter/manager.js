'use strict';
// จัดการการสร้างไฟล์ฟิลเตอร์: สร้างตอนกดปุ่ม และสร้างซ้ำตามเวลาที่ตั้งไว้
const { generateFilter } = require('./generator');
const { normalizeConfig } = require('./config');
const { defaultFilterDir, writeFilterFile } = require('./writer');

class FilterManager {
  /**
   * @param {{store:object, getConfig:()=>object, documentsDir:string, onStatus?:(s:object)=>void}} opts
   */
  constructor({ store, getConfig, documentsDir, onStatus }) {
    this.store = store;
    this.getConfig = () => normalizeConfig(getConfig());
    this.documentsDir = documentsDir;
    this.onStatus = onStatus || (() => {});
    this.timer = null;
    this.running = null;
    this.last = { at: 0, path: null, stats: null, error: null, league: null, fallback: false };
  }

  outputDir(cfg = this.getConfig()) {
    return cfg.outputDir || defaultFilterDir(this.documentsDir);
  }

  status() {
    const cfg = this.getConfig();
    const next = this.timer && this.last.at ? this.last.at + cfg.intervalMin * 60000 : null;
    return { ...this.last, autoUpdate: cfg.autoUpdate, intervalMin: cfg.intervalMin, dir: this.outputDir(cfg), next };
  }

  /** ตั้งเวลาใหม่ตามค่าตั้งค่าปัจจุบัน */
  schedule() {
    clearInterval(this.timer);
    this.timer = null;
    const cfg = this.getConfig();
    if (cfg.autoUpdate) {
      this.timer = setInterval(() => this.run({ refresh: true }), cfg.intervalMin * 60000);
      // สร้างทันทีครั้งแรก ถ้ายังไม่เคยสร้างในรอบนี้
      if (!this.last.at) this.run({ refresh: false });
    }
    this.onStatus(this.status());
  }

  stop() {
    clearInterval(this.timer);
    this.timer = null;
  }

  run({ refresh = true } = {}) {
    if (this.running) return this.running;
    this.running = this._run(refresh).finally(() => {
      this.running = null;
      this.onStatus(this.status());
    });
    return this.running;
  }

  async _run(refresh) {
    try {
      if (refresh || !this.store.items.length) await this.store.refresh(true);
      else if (this.store.inflight) await this.store.inflight;
      if (!this.store.items.length) throw new Error(this.store.error || 'ยังไม่มีข้อมูลราคา');
      const cfg = this.getConfig();
      const st = this.store.status();
      const { text, stats } = generateFilter(this.store.items, this.store.rates, cfg, {
        league: st.league, fallback: st.fallback,
      });
      const file = writeFilterFile(this.outputDir(cfg), cfg.fileName, text);
      this.last = { at: Date.now(), path: file, stats, error: null, league: st.league, fallback: st.fallback };
    } catch (e) {
      this.last = { ...this.last, error: e.message };
    }
    return this.status();
  }
}

module.exports = { FilterManager };
