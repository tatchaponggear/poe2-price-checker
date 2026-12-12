'use strict';
const path = require('node:path');
const fs = require('node:fs');
const {
  app, BrowserWindow, Tray, Menu, globalShortcut, clipboard, screen, ipcMain, nativeImage, shell, Notification, dialog,
} = require('electron');
const { parseItem } = require('./parser');
const P = require('./pricing');
const { PriceStore } = require('./scout');
const { FilterManager } = require('./filter/manager');
const { DEFAULT_CONFIG, BEAM_COLORS, ICON_SHAPES, MIN_INTERVAL, normalizeConfig } = require('./filter/config');
const { summarize } = require('./filter/generator');
const { FilterBladeBot } = require('./fb/bot');
const { normalizeFbConfig, FB_SECTIONS } = require('./fb/plan');

const OVERLAY_WIDTH = 340;
const AUTO_HIDE_MS = 9000;
// อ่านคลิปบอร์ดเฉพาะตอนผู้ใช้กดปุ่มลัด ครั้งละหนึ่งครั้ง ตามกฎ overlay ของ GGG
// (https://www.pathofexile.com/developer/docs/index) ห้ามเพิ่มตัวดูคลิปบอร์ดอัตโนมัติ
// mode: 'local' = ฟิลเตอร์ของโปรแกรม, 'filterblade' = บอต FilterBlade, null = ยังไม่ได้เลือก
const DEFAULTS = { league: 'auto', hotkey: 'CommandOrControl+D', mode: null };
const MODES = ['local', 'filterblade'];

let settings = { ...DEFAULTS };
let tray = null;
let overlay = null;
let hideTimer = null;
let store = null;
let filters = null;
let fbBot = null;
let settingsWin = null;
let homeWin = null;
let fbWin = null;

// ---------- settings ----------
const settingsFile = () => path.join(app.getPath('userData'), 'settings.json');
function loadSettings() {
  try {
    settings = { ...DEFAULTS, ...JSON.parse(fs.readFileSync(settingsFile(), 'utf8')) };
    delete settings.autoOnCopy; // ตัวเลือกเก่าที่เอาออกแล้ว
    if (!MODES.includes(settings.mode)) settings.mode = null;
  } catch {
    settings = { ...DEFAULTS };
  }
}
function saveSettings() {
  try {
    fs.mkdirSync(path.dirname(settingsFile()), { recursive: true });
    fs.writeFileSync(settingsFile(), JSON.stringify(settings, null, 2));
  } catch (e) {
    console.error('save settings failed', e);
  }
}

// ---------- tray icon (วาดเป็นเหรียญสีทองเล็ก ๆ ไม่ต้องใช้ไฟล์รูป) ----------
function makeIcon(size = 32) {
  const buf = Buffer.alloc(size * size * 4);
  const c = (size - 1) / 2;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const d = Math.hypot(x - c, y - c);
      const i = (y * size + x) * 4;
      if (d <= size / 2 - 1) {
        const rim = d > size / 2 - 4;
        // BGRA
        buf[i] = rim ? 20 : 40;
        buf[i + 1] = rim ? 120 : 175;
        buf[i + 2] = rim ? 180 : 235;
        buf[i + 3] = 255;
      }
    }
  }
  return nativeImage.createFromBitmap(buf, { width: size, height: size });
}

// ---------- overlay window ----------
function createOverlay() {
  overlay = new BrowserWindow({
    width: OVERLAY_WIDTH,
    height: 120,
    show: false,
    frame: false,
    transparent: true,
    resizable: false,
    movable: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    fullscreenable: false,
    hasShadow: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  overlay.setAlwaysOnTop(true, 'screen-saver');
  overlay.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  overlay.loadFile(path.join(__dirname, 'overlay.html'));
  overlay.on('blur', () => hideOverlay());
}

function hideOverlay() {
  clearTimeout(hideTimer);
  if (overlay && !overlay.isDestroyed() && overlay.isVisible()) overlay.hide();
}

function placeNearCursor(height) {
  const pt = screen.getCursorScreenPoint();
  const area = screen.getDisplayNearestPoint(pt).workArea;
  let x = pt.x + 18;
  let y = pt.y + 18;
  if (x + OVERLAY_WIDTH > area.x + area.width) x = pt.x - OVERLAY_WIDTH - 18;
  if (y + height > area.y + area.height) y = area.y + area.height - height - 4;
  x = Math.max(area.x, x);
  y = Math.max(area.y, y);
  overlay.setBounds({ x: Math.round(x), y: Math.round(y), width: OVERLAY_WIDTH, height: Math.round(height) });
}

function showOverlay(payload) {
  if (!overlay || overlay.isDestroyed()) createOverlay();
  overlay.webContents.send('show', payload);
  placeNearCursor(overlay.getBounds().height);
  overlay.showInactive(); // ไม่ดึงโฟกัสออกจากเกม
  overlay.setAlwaysOnTop(true, 'screen-saver');
  clearTimeout(hideTimer);
  hideTimer = setTimeout(hideOverlay, AUTO_HIDE_MS);
}

ipcMain.on('resize', (_e, height) => {
  if (!overlay || overlay.isDestroyed()) return;
  const h = Math.min(Math.max(60, Math.ceil(height)), 600);
  if (overlay.getBounds().height !== h) placeNearCursor(h);
});
ipcMain.on('close', () => hideOverlay());
ipcMain.on('hover', (_e, inside) => {
  clearTimeout(hideTimer);
  if (!inside) hideTimer = setTimeout(hideOverlay, 2500);
});
ipcMain.on('open', (_e, url) => {
  if (typeof url === 'string' && /^https:\/\/(www\.pathofexile\.com|poe2scout\.com)\//.test(url)) {
    shell.openExternal(url);
  }
});

// ---------- price check ----------
function tradeUrl(item, league) {
  if (!league) return null;
  const query = { query: { status: { option: 'online' }, type: item.baseType } };
  if (item.rarity === 'Unique' && item.name) query.query.name = item.name;
  return `https://www.pathofexile.com/trade2/search/poe2/${encodeURIComponent(league)}?q=${encodeURIComponent(JSON.stringify(query))}`;
}

function priceLine(entry, rates, stack = 1) {
  const c = P.convert(entry.CurrentPrice, rates);
  return {
    label: entry.Text,
    icon: entry.IconUrl || null,
    main: P.primaryLabel(entry.CurrentPrice, rates),
    exalted: P.fmt(c.exalted),
    chaos: P.fmt(c.chaos),
    divine: P.fmt(c.divine),
    stackTotal: stack > 1 ? P.primaryLabel(entry.CurrentPrice * stack, rates) : null,
  };
}

function buildPayload(item) {
  const st = store.status();
  const base = {
    league: st.league,
    fallback: st.fallback,
    updatedAt: st.updatedAt,
    error: st.error,
  };
  if (!item) return { ...base, message: 'คลิปบอร์ดไม่ใช่ไอเทม PoE2 — ชี้ไอเทมในเกมแล้วกด Ctrl+C ก่อน' };
  if (!st.itemCount) {
    store.refresh();
    return { ...base, item, message: st.error ? `โหลดราคาไม่สำเร็จ: ${st.error}` : 'กำลังโหลดราคา... ลองใหม่อีกครั้ง' };
  }
  const r = P.lookup(store.index, item);
  const payload = { ...base, item, tradeUrl: tradeUrl(item, st.league) };
  if (r.kind === 'exact') {
    payload.lines = [priceLine(r.entry, store.rates, item.stackSize)];
  } else if (r.kind === 'candidates') {
    payload.message = 'ยังไม่ identify — ยูนีคที่เป็นไปได้:';
    payload.lines = r.entries.slice(0, 8).map((e) => priceLine(e, store.rates));
  } else if (r.reason === 'needs-trade') {
    payload.message = 'ไอเทม Rare/Magic ไม่มีราคากลาง — กดปุ่มด้านล่างเพื่อเปิดหน้าเทรด';
  } else {
    payload.message = 'ไม่พบไอเทมนี้ในข้อมูล poe2scout';
  }
  return payload;
}

function priceCheck(text) {
  const item = parseItem(text);
  showOverlay(buildPayload(item));
}

// ---------- hotkey / clipboard watcher ----------
function registerHotkey() {
  globalShortcut.unregisterAll();
  const ok = globalShortcut.register(settings.hotkey, () => priceCheck(clipboard.readText()));
  if (!ok) {
    new Notification({ title: 'PoE2 Price Checker', body: `ลงทะเบียนปุ่มลัด ${settings.hotkey} ไม่สำเร็จ (อาจมีโปรแกรมอื่นใช้อยู่)` }).show();
  }
}

// ---------- tray ----------
function fmtTime(ms) {
  if (!ms) return '-';
  return new Date(ms).toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit' });
}

function rebuildTray() {
  if (!tray) return;
  const st = store.status();
  const leagueItems = [
    { label: 'อัตโนมัติ (ลีกปัจจุบัน)', type: 'radio', checked: settings.league === 'auto', click: () => setLeague('auto') },
    { type: 'separator' },
    ...st.leagues.map((l) => ({ label: l, type: 'radio', checked: settings.league === l, click: () => setLeague(l) })),
  ];
  const statusLabel = st.error
    ? `ผิดพลาด: ${st.error}`.slice(0, 80)
    : `ลีก: ${st.league || '-'}${st.fallback ? ' (ลีกใหม่ยังไม่มีข้อมูล)' : ''}`;
  const menu = Menu.buildFromTemplate([
    { label: statusLabel, enabled: false },
    { label: `ราคา ${st.itemCount} รายการ · อัปเดต ${fmtTime(st.updatedAt)}`, enabled: false },
    { type: 'separator' },
    { label: `เช็กราคา (${settings.hotkey.replace('CommandOrControl', 'Ctrl')})`, click: () => priceCheck(clipboard.readText()) },
    { type: 'separator' },
    { label: `เลือกรูปแบบฟิลเตอร์... (ตอนนี้: ${MODE_NAMES[settings.mode] || 'ยังไม่ได้เลือก'})`, click: openHome },
    { type: 'separator' },
    { label: `${settings.mode === 'local' ? '● ' : ''}แบบที่ 1 ฟิลเตอร์ของโปรแกรม`, enabled: false },
    { label: filterStatusLabel(), enabled: false },
    { label: 'ตั้งค่า...', click: openFilterSettings },
    { label: 'สร้างฟิลเตอร์ตอนนี้', click: () => filters.run() },
    { label: 'เปิดโฟลเดอร์ฟิลเตอร์', click: () => shell.openPath(filters.outputDir()) },
    { type: 'separator' },
    { label: `${settings.mode === 'filterblade' ? '● ' : ''}แบบที่ 2 บอต FilterBlade`, enabled: false },
    { label: fbStatusLabel(), enabled: false },
    { label: 'ตั้งค่าบอต...', click: openFbSettings },
    { label: 'เปิดหน้าต่าง FilterBlade (login / Sync)', click: () => fbBot.show() },
    { label: 'อัปเดตขั้นราคาบน FilterBlade ตอนนี้', click: () => fbBot.run() },
    { type: 'separator' },
    { label: 'ลีก', submenu: leagueItems },
    { label: 'รีเฟรชราคาตอนนี้', click: () => store.refresh() },
    { label: 'เปิด poe2scout.com', click: () => shell.openExternal('https://poe2scout.com/') },
    { label: 'เปิดไฟล์ตั้งค่า', click: () => { saveSettings(); shell.openPath(settingsFile()); } },
    { type: 'separator' },
    { label: "Not affiliated with or endorsed by Grinding Gear Games", enabled: false },
    { label: 'ออก', click: () => app.quit() },
  ]);
  tray.setContextMenu(menu);
  tray.setToolTip(`PoE2 Price Checker — ${st.league || 'กำลังโหลด'}`);
}

const MODE_NAMES = { local: 'ฟิลเตอร์ของโปรแกรม', filterblade: 'บอต FilterBlade' };

// ---------- หน้าต่างเลือกรูปแบบ และหน้าต่างตั้งค่าบอต ----------
function appWindow(file, title, width, height) {
  const w = new BrowserWindow({
    width, height, minWidth: 560, minHeight: 480, title,
    backgroundColor: '#13110f',
    autoHideMenuBar: true,
    webPreferences: { preload: path.join(__dirname, 'app-ui', 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true },
  });
  w.loadFile(path.join(__dirname, 'app-ui', file));
  return w;
}
function openHome() {
  if (homeWin && !homeWin.isDestroyed()) { homeWin.show(); homeWin.focus(); return homeWin; }
  homeWin = appWindow('home.html', 'เลือกรูปแบบฟิลเตอร์ — PoE2 Price Checker', 920, 700);
  homeWin.on('closed', () => { homeWin = null; });
  return homeWin;
}
function openFbSettings() {
  if (fbWin && !fbWin.isDestroyed()) { fbWin.show(); fbWin.focus(); return fbWin; }
  fbWin = appWindow('fb.html', 'บอต FilterBlade — PoE2 Price Checker', 820, 900);
  fbWin.on('closed', () => { fbWin = null; });
  return fbWin;
}
function sendTo(win, ch, arg) {
  if (win && !win.isDestroyed()) win.webContents.send(ch, arg);
}
function broadcastState() {
  rebuildTray();
  sendTo(homeWin, 'app:state');
  sendTo(fbWin, 'app:state');
}
function setMode(mode) {
  if (!MODES.includes(mode)) return;
  settings.mode = mode;
  saveSettings();
  filters.schedule();
  fbBot.schedule();
  broadcastState();
}

ipcMain.handle('app:state', () => {
  const st = store.status();
  const f = filters.status();
  return {
    mode: settings.mode,
    fallback: st.fallback,
    priceLine: st.error ? `ราคา: ผิดพลาด ${st.error}`
      : `ราคาจาก poe2scout ลีก ${st.league || '-'} · ${st.itemCount} รายการ${st.fallback ? ' · ลีกใหม่ยังไม่มีข้อมูล ตอนนี้ใช้ราคาลีกเก่า' : ''}`,
    localLine: `${f.at ? `สร้างไฟล์ล่าสุด ${fmtTime(f.at)}` : 'ยังไม่ได้สร้างไฟล์'} · ${normalizeConfig(settings.filter).autoUpdate ? `ตั้งอัตโนมัติทุก ${normalizeConfig(settings.filter).intervalMin} นาที` : 'ยังไม่ได้เปิดอัตโนมัติ'}`,
    fbLine: fbStatusLabel().replace(/^FilterBlade: /, ''),
  };
});
ipcMain.handle('app:setMode', (_e, mode) => setMode(mode));
ipcMain.handle('app:openSettings', (_e, mode) => (mode === 'filterblade' ? openFbSettings() : openFilterSettings()) && null);
ipcMain.handle('fb:load', () => {
  const st = store.status();
  return {
    config: normalizeFbConfig(settings.fb),
    sections: FB_SECTIONS,
    active: settings.mode === 'filterblade',
    league: st.league,
    fallback: st.fallback,
    exPerDivine: store.rates.exPerDivine || 0,
    status: fbBot.status(),
  };
});
ipcMain.handle('fb:save', (_e, cfg) => {
  settings.fb = normalizeFbConfig(cfg);
  saveSettings();
  fbBot.schedule();
  rebuildTray();
  return { config: settings.fb, status: fbBot.status() };
});
ipcMain.handle('fb:run', () => { fbBot.run(); });
ipcMain.handle('fb:show', () => fbBot.show());

function fbStatusLabel() {
  if (!fbBot) return 'FilterBlade: -';
  const f = fbBot.status();
  if (f.running) return 'FilterBlade: กำลังอัปเดต...';
  if (f.error) return `FilterBlade: ${f.error}`.slice(0, 80);
  return f.at ? `FilterBlade: ย้ายล่าสุด ${f.moves} ชิ้น เมื่อ ${fmtTime(f.at)}` : 'FilterBlade: ยังไม่ได้รัน';
}

function filterStatusLabel() {
  if (!filters) return 'ฟิลเตอร์: -';
  const f = filters.status();
  if (f.error) return `ฟิลเตอร์: ผิดพลาด ${f.error}`.slice(0, 80);
  const auto = f.autoUpdate ? `อัตโนมัติทุก ${f.intervalMin} นาที` : 'ปิดอัตโนมัติ';
  return `ฟิลเตอร์: ${f.at ? `สร้างล่าสุด ${fmtTime(f.at)}` : 'ยังไม่ได้สร้าง'} · ${auto}`;
}

// ---------- loot filter settings window ----------
function openFilterSettings() {
  if (settingsWin && !settingsWin.isDestroyed()) {
    settingsWin.show();
    settingsWin.focus();
    return;
  }
  settingsWin = new BrowserWindow({
    width: 980,
    height: 820,
    minWidth: 760,
    minHeight: 500,
    title: 'ตั้งค่าลูทฟิลเตอร์ — PoE2 Price Checker',
    backgroundColor: '#12100e',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'filter-ui', 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  settingsWin.loadFile(path.join(__dirname, 'filter-ui', 'settings.html'));
  settingsWin.on('closed', () => { settingsWin = null; });
}

function pushFilterStatus(st) {
  rebuildTray();
  if (settingsWin && !settingsWin.isDestroyed()) settingsWin.webContents.send('filter:status', st);
}

ipcMain.handle('filter:load', () => ({
  config: normalizeConfig(settings.filter),
  defaults: normalizeConfig(DEFAULT_CONFIG),
  defaultDir: filters.outputDir(normalizeConfig({ ...settings.filter, outputDir: null })),
  status: filters.status(),
  rates: store.rates,
  beamColors: BEAM_COLORS,
  iconShapes: ICON_SHAPES,
  minInterval: MIN_INTERVAL,
}));
ipcMain.handle('filter:preview', (_e, cfg) => ({
  ...summarize(store.items, store.rates, cfg),
  rates: store.rates,
  league: store.status().league,
  fallback: store.fallback,
}));
ipcMain.handle('filter:save', (_e, cfg) => {
  settings.filter = normalizeConfig(cfg);
  saveSettings();
  filters.schedule();
  return { config: settings.filter, status: filters.status() };
});
ipcMain.handle('filter:run', () => filters.run({ refresh: false }));
ipcMain.handle('filter:pickDir', async () => {
  const r = await dialog.showOpenDialog(settingsWin, {
    title: 'เลือกโฟลเดอร์ที่จะบันทึกฟิลเตอร์',
    defaultPath: filters.outputDir(),
    properties: ['openDirectory', 'createDirectory'],
  });
  return r.canceled ? null : r.filePaths[0];
});
ipcMain.handle('filter:sounds', () => {
  try {
    return fs.readdirSync(filters.outputDir()).filter((f) => /\.(mp3|wav)$/i.test(f) && !/["\\/]/.test(f)).sort();
  } catch {
    return [];
  }
});
ipcMain.handle('filter:openDir', () => shell.openPath(filters.outputDir()));

function setLeague(name) {
  settings.league = name;
  saveSettings();
  store.refresh(true);
}

// สำหรับทดสอบ: PC_DEMO_FILE=ไฟล์ข้อความไอเทม PC_DEMO_OUT=ภาพ.png npm start
async function runDemo(file, out) {
  await store.refresh(true);
  priceCheck(fs.readFileSync(file, 'utf8'));
  if (!out) return;
  await new Promise((r) => setTimeout(r, 1500));
  const img = await overlay.webContents.capturePage();
  fs.writeFileSync(out, img.toPNG());
  app.quit();
}

// สำหรับทดสอบ: ถ่ายภาพหน้าต่างตั้งค่าฟิลเตอร์ (ด้านบน/ด้านล่าง) แล้วปิดโปรแกรม
async function shootSettings(prefix) {
  openFilterSettings();
  settingsWin.webContents.on('console-message', (e) => console.log('[settings]', e.message));
  await store.refresh(true);
  await new Promise((r) => setTimeout(r, 2500));
  if (process.env.PC_SETTINGS_RUN) {
    await settingsWin.webContents.executeJavaScript("document.getElementById('saveRun').click()");
    await new Promise((r) => setTimeout(r, 3000));
  }
  const steps = (process.env.PC_SETTINGS_STEPS || 'file').split(',');
  for (const name of steps) {
    // file , styles , other , cat|<id> , cat|<id>|open
    const [kind, id, open] = name.split('|');
    const js = kind === 'cat'
      ? `document.querySelector('.nav-item[data-cat="${id}"]').click();${open ? "document.querySelector('.trow-head').click();" : ''}`
      : `document.querySelector('.nav-item[data-page="${kind}"]').click()`;
    await settingsWin.webContents.executeJavaScript(js);
    await new Promise((r) => setTimeout(r, 400));
    fs.writeFileSync(`${prefix}-${name.replace(/[|:]/g, '_')}.png`, (await settingsWin.webContents.capturePage()).toPNG());
  }
  app.quit();
}

// สำหรับทดสอบ: PC_APP_SHOT=prefix → ถ่ายภาพหน้าเลือกแบบ และหน้าตั้งค่าบอต
async function shootApp(prefix) {
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  await store.refresh(true);
  if (process.env.PC_APP_MODE) setMode(process.env.PC_APP_MODE);
  const h = openHome();
  const f = openFbSettings();
  await wait(2500);
  fs.writeFileSync(`${prefix}-home.png`, (await h.webContents.capturePage()).toPNG());
  fs.writeFileSync(`${prefix}-fb.png`, (await f.webContents.capturePage()).toPNG());
  app.quit();
}

// สำหรับพัฒนา: PC_FB_PROBE=prefix → เปิดหน้าต่าง FilterBlade ให้ผู้ใช้ใช้งานเอง แล้วบันทึกปุ่มที่เห็นและภาพหน้าจอทุก 4 วินาที (อ่านอย่างเดียว ไม่กดอะไร)
async function fbProbe(prefix) {
  await fbBot.show();
  const wc = fbBot.window().webContents;
  setInterval(async () => {
    try {
      if (!/^https:\/\/(www\.)?filterblade\.xyz/.test(wc.getURL())) return; // ไม่บันทึกหน้า login ของ pathofexile.com
      // คำสั่งนำทางอย่างเดียว (เปิดเมนู) ห้ามกด Save/Sync จากที่นี่
      const cmdFile = prefix + '.cmd';
      if (fs.existsSync(cmdFile)) {
        const cmd = fs.readFileSync(cmdFile, 'utf8').trim();
        fs.unlinkSync(cmdFile);
        if (/^navBarBtn[a-z]+$/i.test(cmd)) await wc.executeJavaScript(`document.getElementById(${JSON.stringify(cmd)}).click()`);
        if (cmd === 'focus') await fbBot.show();
        if (cmd === 'quit') { await wc.session.cookies.flushStore(); app.quit(); return; }
        if (cmd.startsWith('find:')) {
          const re = cmd.slice(5);
          const det = await wc.executeJavaScript(`(() => {
            const re = new RegExp(${JSON.stringify(re)});
            const vis = (e) => e.offsetParent !== null;
            const d = (e) => e.tagName + '#' + e.id + '.' + [...e.classList].join('.') + (e.getAttribute('onclick') ? ' onclick=' + e.getAttribute('onclick').slice(0, 100) : '') + ' "' + (e.innerText || '').trim().replace(/\\s+/g, ' ').slice(0, 40) + '"';
            const hits = [...document.querySelectorAll('body *')].filter((e) => vis(e) && re.test(e.innerText || '') && ![...e.children].some((c) => re.test(c.innerText || '')));
            return hits.slice(0, 8).map((e) => { const out = []; for (let i = 0; e && i < 7; i++, e = e.parentElement) out.push(d(e)); return out; });
          })()`);
          fs.writeFileSync(prefix + '.find.json', JSON.stringify(det, null, 2));
        }
        if (cmd.startsWith('load:')) {
          // กด Load ของฟิลเตอร์ที่ชื่อตรงในหน้า My Filters (แค่โหลดเข้าหน้าแก้ ไม่ได้เซฟ)
          await wc.executeJavaScript(`(() => {
            const name = ${JSON.stringify(cmd.slice(5))};
            const btns = [...document.querySelectorAll('button')].filter((b) => b.offsetParent && b.innerText.trim() === 'Load');
            const b = btns.find((b) => { let p = b; for (let i = 0; i < 5 && p; i++, p = p.parentElement) { if ([...p.querySelectorAll('*')].some((e) => e.children.length === 0 && e.textContent.trim() === name)) return true; } return false; });
            if (b) b.click();
            return !!b;
          })()`);
        }
        if (cmd.startsWith('targets:')) {
          const pg = require('./fb/page');
          const call = (fn, arg) => wc.executeJavaScript(`(${fn.toString()})(${JSON.stringify(arg)})`, true);
          const out = { load: (await call(pg.fbLoadSaved, cmd.slice(8))).ok };
          if (out.load) out.exp = await call(pg.fbOpenExport);
          fs.writeFileSync(prefix + '.targets.json', JSON.stringify(out, null, 2));
        }
        if (cmd.startsWith('sync-test:')) {
          // ทดสอบ Sync จริงหนึ่งครั้ง (ใช้เมื่อผู้ใช้อนุญาตเท่านั้น): โหลดฟิลเตอร์ที่เซฟไว้ แล้ว Save & Upload once ไม่ย้ายของ
          const pg = require('./fb/page');
          const call = (fn, arg) => wc.executeJavaScript(`(${fn.toString()})(${JSON.stringify(arg)})`, true);
          const out = { load: await call(pg.fbLoadSaved, cmd.slice(10)) };
          if (out.load.ok) out.exp = await call(pg.fbOpenExport);
          if (out.exp && out.exp.ok) out.sync = await call(pg.fbSaveAndUpload, 'new');
          await new Promise((r) => setTimeout(r, 2000));
          out.after = await wc.executeJavaScript(`[...document.querySelectorAll('body *')].filter((e) => e.offsetParent !== null && e.children.length === 0 && e.textContent.trim().length > 2).map((e) => e.textContent.trim().replace(/\\s+/g, ' ')).filter((t) => !/^(START|OVERVIEW|CUSTOMIZE|SIMULATE|THEMES|ADVANCED|EXPORT|SETTINGS|FAQ|DISCORD|PROFILE|REPORT AN ISSUE|MY FILTERS)$/.test(t)).slice(0, 60)`);
          fs.writeFileSync(prefix + '.sync.json', JSON.stringify(out, null, 2));
        }
        if (cmd === 'detail') {
          const det = await wc.executeJavaScript(`(() => {
            const vis = (e) => e.offsetParent !== null;
            const d = (e) => e.tagName + '#' + e.id + '.' + [...e.classList].join('.') + (e.getAttribute('onclick') ? ' onclick=' + e.getAttribute('onclick').slice(0, 80) : '');
            const deepest = (re) => [...document.querySelectorAll('body *')].filter((e) => vis(e) && re.test(e.innerText || '') && ![...e.children].some((c) => re.test(c.innerText || '')));
            const chain = (e) => { const out = []; for (let i = 0; e && i < 6; i++, e = e.parentElement) out.push(d(e)); return out; };
            return {
              selects: [...document.querySelectorAll('select')].filter(vis).map((s) => ({ id: s.id, value: s.value, options: [...s.options].map((o) => o.value + '=' + o.text.slice(0, 50)) })),
              upload: deepest(/Upload once/).map(chain),
              myFilters: deepest(/^\\s*MY FILTERS\\s*$/i).map(chain),
              name: (document.getElementById('popUpSaveStateInput_save_state_namedlScreen') || {}).value || null,
            };
          })()`);
          fs.writeFileSync(prefix + '.detail.json', JSON.stringify(det, null, 2));
        }
        if (cmd === 'profile') {
          const href = await wc.executeJavaScript(`(document.getElementById('navBarPageLink_Profile') || {}).href || ''`);
          if (/^https:\/\/(www\.)?filterblade\.xyz\//.test(href)) await wc.loadURL(href);
        }
                if (cmd === 'continue-without-saving') {
          await wc.executeJavaScript(`[...document.querySelectorAll('button')].find((b) => b.offsetParent && b.innerText.trim() === 'Continue without saving').click()`);
        }
        await new Promise((r) => setTimeout(r, 2500));
      }
      const info = await wc.executeJavaScript(`(() => {
        const vis = (e) => e.offsetParent !== null;
        const txt = (e) => (e.innerText || e.value || '').trim().replace(/\\s+/g, ' ').slice(0, 60);
        return {
          url: location.href.replace(/([?&](code|state|token)=)[^&]*/g, '$1…'),
          login: (document.getElementById('headerLoginButton') || {}).innerText || null,
          buttons: [...document.querySelectorAll('button, .Interactable, [onclick], a.button, input[type=button]')].filter(vis)
            .map((e) => e.tagName + '#' + e.id + '.' + [...e.classList].slice(0, 3).join('.') + ' "' + txt(e) + '"').slice(0, 120),
          links: [...document.querySelectorAll('a[href]')].filter(vis).map((a) => txt(a) + ' -> ' + a.getAttribute('href').slice(0, 120)).slice(0, 80),
          inputs: [...document.querySelectorAll('input, select, textarea')].filter(vis)
            .map((e) => e.tagName + '#' + e.id + ' type=' + e.type + ' ph=' + (e.placeholder || '')).slice(0, 40),
        };
      })()`);
      fs.writeFileSync(prefix + '.json', JSON.stringify(info, null, 2));
      // หน้าต่างอื่นที่ FilterBlade เปิดขึ้นมา (popup)
      const others = BrowserWindow.getAllWindows().filter((w) => w.webContents !== wc && /filterblade\.xyz/.test(w.webContents.getURL()));
      fs.writeFileSync(prefix + '.windows.json', JSON.stringify(others.map((w) => w.webContents.getURL().replace(/([?&](code|token)=)[^&]*/g, '$1…'))));
      for (const [i, w] of others.entries()) fs.writeFileSync(`${prefix}.win${i}.png`, (await w.webContents.capturePage()).toPNG());
      fs.writeFileSync(prefix + '.png', (await wc.capturePage()).toPNG());
    } catch (e) {
      fs.writeFileSync(prefix + '.err', String(e));
    }
  }, 4000);
}

// สำหรับทดสอบ: PC_FB_TEST=ภาพ.png → รันบอต FilterBlade หนึ่งรอบ บันทึก log และภาพหน้าต่าง แล้วปิด
async function fbTest(out) {
  try {
    settings.fb = { ...settings.fb, allowOldLeague: true, testUnsaved: true, ...(process.env.PC_FB_SECTIONS ? { sections: process.env.PC_FB_SECTIONS.split(',') } : {}) }; // ทดสอบเท่านั้น
    await store.refresh(true);
    await fbBot.run({ reload: true });
    const st = fbBot.status();
    fs.writeFileSync(out.replace(/\.png$/, '.log'), JSON.stringify(st, null, 2));
    fs.writeFileSync(out.replace(/\.png$/, '.visible.txt'), String(fbBot.window().isVisible()));
  } catch (e) {
    console.error(e);
  }
  app.quit();
}

// ---------- app lifecycle ----------
if (process.env.PC_USER_DATA) app.setPath('userData', process.env.PC_USER_DATA); // แยกข้อมูลตอนทดสอบ
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    new Notification({ title: 'PoE2 Price Checker', body: 'โปรแกรมเปิดอยู่แล้วที่ system tray' }).show();
  });

  app.whenReady().then(() => {
    if (process.platform === 'darwin' && app.dock) app.dock.hide();
    loadSettings();
    store = new PriceStore({
      getPreferredLeague: () => settings.league,
      onUpdate: () => {
        rebuildTray();
        if (settingsWin && !settingsWin.isDestroyed()) settingsWin.webContents.send('filter:data');
        sendTo(homeWin, 'app:state');
        sendTo(fbWin, 'app:state');
      },
    });
    fbBot = new FilterBladeBot({
      store,
      // ตั้งเวลาทำงานเฉพาะตอนเลือกแบบบอต FilterBlade (กดรันเองได้เสมอ)
      getConfig: () => ({ ...settings.fb, enabled: !!(settings.fb && settings.fb.enabled) && settings.mode === 'filterblade' }),
      onStatus: (st) => {
        rebuildTray();
        sendTo(fbWin, 'fb:status', st);
        sendTo(homeWin, 'fb:status', st);
      },
    });
    filters = new FilterManager({
      store,
      // อัปเดตไฟล์อัตโนมัติเฉพาะตอนเลือกแบบฟิลเตอร์ของโปรแกรม
      getConfig: () => ({ ...settings.filter, autoUpdate: !!(settings.filter && settings.filter.autoUpdate) && settings.mode === 'local' }),
      documentsDir: process.env.PC_DOCUMENTS_DIR || app.getPath('documents'),
      onStatus: pushFilterStatus,
    });
    tray = new Tray(makeIcon(process.platform === 'darwin' ? 18 : 32));
    tray.on('click', () => tray.popUpContextMenu());
    rebuildTray();
    createOverlay();
    registerHotkey();
    store.start();
    filters.schedule();
    fbBot.schedule();
    if (process.env.PC_FB_TEST) fbTest(process.env.PC_FB_TEST);
    if (process.env.PC_FB_PROBE) fbProbe(process.env.PC_FB_PROBE);
    if (process.env.PC_OPEN_FILTER_SETTINGS) openFilterSettings();
    if (!settings.mode && !process.env.PC_SETTINGS_SHOT && !process.env.PC_FB_TEST && !process.env.PC_DEMO_FILE) openHome(); // เปิดครั้งแรกให้เลือกแบบ
    if (process.env.PC_APP_SHOT) shootApp(process.env.PC_APP_SHOT).catch((e) => { console.error(e); app.quit(); });
    if (process.env.PC_SETTINGS_SHOT) {
      shootSettings(process.env.PC_SETTINGS_SHOT).catch((e) => { console.error(e); app.quit(); });
    }
    if (process.env.PC_DEMO_FILE) runDemo(process.env.PC_DEMO_FILE, process.env.PC_DEMO_OUT);
  });

  app.on('window-all-closed', (e) => e.preventDefault()); // อยู่ใน tray ต่อ
  app.on('will-quit', () => {
    globalShortcut.unregisterAll();
    if (store) store.stop();
    if (filters) filters.stop();
    if (fbBot) fbBot.stop();
  });
}
