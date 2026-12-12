'use strict';
// บอตอัปเดตขั้นราคาบน filterblade.xyz ตามราคา poe2scout
// เปิดหน้าเว็บจริงในหน้าต่างของโปรแกรม (ผู้ใช้ login เองในหน้าต่างนี้ โปรแกรมไม่เห็นรหัสผ่าน)
const { BrowserWindow, shell } = require('electron');
const page = require('./page');
const { normalizeFbConfig, planMoves, priceMap } = require('./plan');

const PARTITION = 'persist:filterblade';
const ALLOWED_HOSTS = /^https:\/\/((www\.)?filterblade\.xyz|(www\.)?pathofexile\.com)(\/|$)/;
const MOVE_DELAY_MS = 250;

const call = (wc, fn, arg) => wc.executeJavaScript(`(${fn.toString()})(${JSON.stringify(arg)})`, true);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

class FilterBladeBot {
  constructor({ store, getConfig, onStatus }) {
    this.store = store;
    this.getConfig = () => normalizeFbConfig(getConfig());
    this.onStatus = onStatus || (() => {});
    this.win = null;
    this.timer = null;
    this.running = null;
    this.last = { at: 0, ok: null, log: [], moves: 0, error: null };
  }

  status() {
    const c = this.getConfig();
    return { ...this.last, running: !!this.running, enabled: c.enabled, intervalMin: c.intervalMin,
      next: this.timer && this.last.at ? this.last.at + c.intervalMin * 60000 : null };
  }

  window() {
    if (this.win && !this.win.isDestroyed()) return this.win;
    this.win = new BrowserWindow({
      width: 1300,
      height: 900,
      title: 'FilterBlade — ควบคุมโดย PoE2 Price Checker',
      autoHideMenuBar: true,
      show: false,
      webPreferences: { partition: PARTITION, contextIsolation: true, sandbox: true, backgroundThrottling: false },
    });
    const wc = this.win.webContents;
    // อนุญาตเฉพาะ FilterBlade และหน้า login ของ pathofexile.com ที่เหลือเปิดในเบราว์เซอร์ปกติ
    wc.setWindowOpenHandler(({ url }) => {
      if (ALLOWED_HOSTS.test(url)) return { action: 'allow' };
      if (/^https:\/\//.test(url)) shell.openExternal(url);
      return { action: 'deny' };
    });
    wc.on('will-navigate', (e, url) => {
      if (!ALLOWED_HOSTS.test(url)) { e.preventDefault(); if (/^https:\/\//.test(url)) shell.openExternal(url); }
    });
    // บันทึก cookie (การ login) ลงดิสก์ทันทีหลังเปลี่ยนหน้า เพื่อไม่ให้หลุดถ้าโปรแกรมถูกปิดกะทันหัน
    wc.on('did-navigate', () => wc.session.cookies.flushStore().catch(() => {}));
    wc.on('did-navigate-in-page', () => wc.session.cookies.flushStore().catch(() => {}));
    this.win.on('closed', () => { this.win = null; });
    return this.win;
  }

  /** เปิดหน้าต่างให้ผู้ใช้ login / เลือกฟิลเตอร์เอง */
  async show() {
    const w = this.window();
    if (!w.webContents.getURL().startsWith('https://www.filterblade.xyz')) await w.loadURL(this.getConfig().url);
    w.show();
    // ดึงหน้าต่างขึ้นมาหน้าสุด (บน macOS โปรแกรมซ่อนไอคอนใน Dock จึงต้องบังคับ)
    if (process.platform === 'darwin') require('electron').app.focus({ steal: true });
    w.setAlwaysOnTop(true);
    w.focus();
    setTimeout(() => { if (!w.isDestroyed()) w.setAlwaysOnTop(false); }, 1500);
  }

  schedule() {
    clearInterval(this.timer);
    this.timer = null;
    const c = this.getConfig();
    if (c.enabled) this.timer = setInterval(() => this.run({ reload: true }), c.intervalMin * 60000);
    this.onStatus(this.status());
  }

  stop() {
    clearInterval(this.timer);
    this.timer = null;
  }

  run(opts = {}) {
    if (this.running) return this.running;
    this.running = this._run(opts)
      .catch((e) => { this.last = { ...this.last, at: Date.now(), ok: false, error: e.message }; })
      .finally(() => { this.running = null; this.onStatus(this.status()); });
    this.onStatus(this.status());
    return this.running;
  }

  async _run({ reload = false } = {}) {
    const cfg = this.getConfig();
    const log = [];
    const say = (m) => { log.push(m); this.last = { ...this.last, log: [...log] }; this.onStatus(this.status()); };

    if (!this.store.items.length) await this.store.refresh(true);
    if (!this.store.items.length) throw new Error(this.store.error || 'ยังไม่มีราคาจาก poe2scout');
    if (this.store.fallback && !cfg.allowOldLeague) {
      // ราคาลีกเก่าจะทำให้ขั้นบน FilterBlade เพี้ยน รอจนกว่า poe2scout จะมีข้อมูลลีกปัจจุบัน
      throw new Error(`poe2scout ยังไม่มีราคาลีกปัจจุบัน (มีแค่ ${this.store.status().league}) จึงยังไม่ย้ายของบน FilterBlade`);
    }
    const prices = priceMap(this.store.items);
    const exPerDivine = this.store.rates.exPerDivine;

    const testMode = !!cfg.testUnsaved; // ทดสอบเท่านั้น: แก้ฟิลเตอร์ตั้งต้นโดยไม่ login/ไม่ Sync
    if (!cfg.filterName && !testMode) throw new Error('ยังไม่ได้ใส่ชื่อฟิลเตอร์ที่เซฟไว้บน FilterBlade (ตั้งค่าบอต ข้อ 1)');

    const w = this.window();
    const wc = w.webContents;
    if (reload || !wc.getURL().startsWith('https://www.filterblade.xyz')) {
      say('เปิด FilterBlade...');
      await w.loadURL(cfg.url);
    }
    // ทำงานในหน้าต่างที่ซ่อนอยู่: ไม่แย่งโฟกัส ไม่ขยับเมาส์/คีย์บอร์ด ผู้ใช้ใช้คอมหรือเล่นเกมต่อได้
    const ready = await call(wc, page.fbWaitReady, 60000);
    if (!ready.ok) throw new Error(ready.error);

    if (!testMode) {
      if (!(await call(wc, page.fbLoginState)).loggedIn) throw new Error('ยังไม่ได้ login FilterBlade: เปิดหน้าต่าง FilterBlade แล้ว login ก่อน');
      say(`โหลดฟิลเตอร์ "${cfg.filterName}"...`);
      const loaded = await call(wc, page.fbLoadSaved, cfg.filterName);
      if (!loaded.ok) throw new Error(loaded.error);
    }

    let total = 0;
    let failed = 0;
    for (const section of cfg.sections) {
      const opened = await call(wc, page.fbOpenSection, section);
      if (!opened.ok) { say(`ข้าม ${section}: ${opened.error}`); continue; }
      const read = await call(wc, page.fbReadTiers, opened.bodyId);
      if (!read.ok) { say(`ข้าม ${section}: ${read.error}`); continue; }
      const current = Object.fromEntries(Object.entries(read.tiers).map(([k, v]) => [k, v.items]));
      const plan = planMoves(current, prices, cfg, exPerDivine);
      const available = plan.moves.filter((m) => read.tiers[m.to]);
      say(`${section}: ย้าย ${available.length} ชิ้น · คงเดิม ${plan.kept} · ไม่มีราคา ${plan.unpriced.length}${plan.multi.length ? ` · อยู่หลายขั้น (ไม่แตะ) ${plan.multi.length}` : ''}`);
      for (const m of available) {
        const r = await call(wc, page.fbMoveItem, { inputId: read.tiers[m.to].inputId, name: m.name });
        if (r.ok) { total++; say(`  ${m.name}: ${m.from} → ${m.to}`); } else { failed++; say(`  ✗ ${r.error}`); }
        await sleep(MOVE_DELAY_MS);
      }
    }

    let syncError = null;
    let synced = false;
    if (testMode) {
      say('โหมดทดสอบ: ไม่เซฟและไม่ Sync');
    } else if (total === 0) {
      say('ไม่มีของต้องย้าย จึงไม่ต้องเซฟหรือ Sync');
    } else if (!cfg.sync) {
      say('ย้ายเสร็จแล้ว (ปิด Sync อัตโนมัติไว้): กด Export → Save & Upload once เองในหน้าต่าง FilterBlade');
    } else {
      // เซฟทับฟิลเตอร์เดิม แล้วส่งเข้าบัญชี PoE ไปยังปลายทางชื่อเดียวกับฟิลเตอร์ (ไม่สร้างปลายทางใหม่เอง)
      say('เซฟและส่งเข้าบัญชี PoE...');
      const exp = await call(wc, page.fbOpenExport);
      const target = exp.ok && exp.targets.find((t) => t.value !== 'new' && t.text === cfg.filterName);
      if (!exp.ok) syncError = exp.error;
      else if (!target) syncError = `ไม่พบปลายทาง Sync ชื่อ "${cfg.filterName}" ในบัญชี PoE: Sync ครั้งแรกให้กดเองในหน้าต่าง FilterBlade`;
      else {
        const r = await call(wc, page.fbSaveAndUpload, target.value);
        if (r.ok) { synced = true; say(`Sync สำเร็จ: ${r.message}`); } else syncError = `Sync ไม่สำเร็จ: ${r.error}`;
      }
      if (syncError) say(`✗ ${syncError}`);
    }
    const err = [failed ? `ย้ายไม่สำเร็จ ${failed} ชิ้น` : null, syncError].filter(Boolean).join(' · ') || null;
    this.last = { at: Date.now(), ok: !err, log, moves: total, synced, error: err };
  }
}

module.exports = { FilterBladeBot };
