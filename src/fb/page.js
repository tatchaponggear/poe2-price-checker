'use strict';
// ฟังก์ชันที่ฉีดเข้าไปรันในหน้าเว็บ filterblade.xyz (ผ่าน webContents.executeJavaScript)
// ใช้เฉพาะปุ่มและช่องที่ผู้ใช้กดเองได้บนหน้า Customize: เปิดหมวด, ช่อง "Enter BaseType" + Add, ปุ่ม Yes ยืนยันการย้าย
// ห้ามแตะตัวแปรหรือโค้ดภายในของเว็บ

async function fbWaitReady(timeoutMs) {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    const nav = document.getElementById('navBarBtncustomize');
    const busy = [...document.querySelectorAll('label')].some((l) => l.offsetParent && /Initializing FilterBlade/.test(l.textContent));
    if (nav && !busy) return { ok: true };
    await new Promise((r) => setTimeout(r, 500));
  }
  return { ok: false, error: 'หน้า FilterBlade โหลดไม่เสร็จ' };
}

async function fbOpenSection(name) {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const nav = document.getElementById('navBarBtncustomize');
  if (!nav) return { ok: false, error: 'ไม่พบเมนู Customize' };
  nav.click();
  await sleep(600);
  const find = () => [...document.querySelectorAll('label.AccordionLabel')].find((l) => l.textContent.trim() === name);
  // หมวดย่อย (เช่น Splinters) จะโผล่เมื่อเปิดหมวดแม่ก่อน: ไล่เปิดหมวดที่ยังปิดอยู่จนเจอ
  const tried = new Set();
  let label = find();
  // หมวดแม่ที่รู้แล้ว เปิดก่อนเพื่อไม่ต้องไล่ทั้งหน้า
  const PARENT = { Wombgifts: 'Misc.', Splinters: 'Waystones, Tablets & Content Keys', 'Map Fragments & Tablets': 'Waystones, Tablets & Content Keys' };
  if (!label && PARENT[name]) {
    const pl = [...document.querySelectorAll('label.AccordionLabel')].find((l) => l.textContent.trim() === PARENT[name]);
    const pb = pl && pl.closest('.accordion');
    const pbody = pb && document.getElementById(pb.id.replace('AccordionButton', 'AccordionBodyContent'));
    if (pb && (!pbody || !pbody.querySelector('.accordion'))) { tried.add(pb.id); pb.click(); await sleep(900); }
    label = find();
  }
  for (let i = 0; !label && i < 40; i++) {
    // เปิดเฉพาะหมวดที่เนื้อหายังไม่ถูกสร้าง (กดหมวดที่เปิดอยู่จะเป็นการปิด)
    const empty = (b) => {
      const body = document.getElementById(b.id.replace('AccordionButton', 'AccordionBodyContent'));
      return !body || !body.querySelector('.accordion, .VisualControlSortableList');
    };
    const next = [...document.querySelectorAll('div.accordion.AccordionBtnStep1, div.accordion.AccordionBtnStep2')]
      .find((b) => !tried.has(b.id) && b.id && empty(b));
    if (!next) break;
    tried.add(next.id);
    next.click();
    await sleep(700);
    label = find();
  }
  if (!label) return { ok: false, error: `ไม่พบหมวด "${name}"` };
  const btn = label.closest('.accordion');
  const body = btn && document.getElementById(btn.id.replace('AccordionButton', 'AccordionBodyContent'));
  const hasInputs = () => body && body.querySelector('input.VC_SortableListTextInput');
  if (!body || !body.classList.contains('ShowAccordion') || !hasInputs()) btn.click();
  for (let i = 0; i < 30 && !hasInputs(); i++) await sleep(300);
  if (!hasInputs()) return { ok: false, error: `เปิดหมวด "${name}" ไม่สำเร็จ` };
  return { ok: true, bodyId: body.id };
}

function fbReadTiers(bodyId) {
  const body = document.getElementById(bodyId);
  if (!body) return { ok: false, error: 'ไม่พบเนื้อหาหมวด' };
  const tiers = {};
  for (const box of body.querySelectorAll('.CustomizeGroupBox')) {
    const title = box.querySelector('.CustomizeTitle');
    const m = title && /^([SABCDE]) Tier$/i.exec(title.textContent.trim());
    if (!m || tiers[m[1].toUpperCase()]) continue;
    const input = box.querySelector('input.VC_SortableListTextInput');
    const list = box.querySelector('.VisualControlSortableList');
    if (!input || !list) continue;
    tiers[m[1].toUpperCase()] = {
      inputId: input.id,
      items: [...list.querySelectorAll('[data-sortlistelevalue]')].map((e) => e.getAttribute('data-sortlistelevalue')),
    };
  }
  return { ok: Object.keys(tiers).length > 0, tiers, error: Object.keys(tiers).length ? null : 'ไม่พบขั้น S–E ในหมวดนี้' };
}

async function fbMoveItem(args) {
  const { inputId, name } = args;
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const input = document.getElementById(inputId);
  if (!input) return { ok: false, error: 'ไม่พบช่อง Enter BaseType' };
  const container = input.closest('.VisualControlSortableListAddItemContainer');
  const add = container && [...container.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Add');
  if (!add) return { ok: false, error: 'ไม่พบปุ่ม Add' };
  input.value = name;
  input.dispatchEvent(new Event('input', { bubbles: true }));
  add.click();
  let confirmed = false;
  for (let i = 0; i < 15; i++) {
    await sleep(100);
    const yes = [...document.querySelectorAll('.ModalBox_Content button')].find((b) => b.offsetParent && b.textContent.trim() === 'Yes');
    if (yes) {
      if (!yes.parentElement.textContent.includes(name)) return { ok: false, error: `กล่องยืนยันไม่ตรงกับ ${name}` };
      yes.click();
      confirmed = true;
      break;
    }
  }
  await sleep(150);
  const box = input.closest('.CustomizeGroupBox');
  const inList = box && [...box.querySelectorAll('[data-sortlistelevalue]')].some((e) => e.getAttribute('data-sortlistelevalue') === name);
  return { ok: inList, confirmed, error: inList ? null : `ย้าย ${name} ไม่สำเร็จ` };
}

module.exports = { fbWaitReady, fbOpenSection, fbReadTiers, fbMoveItem };

// ---------- โหลดฟิลเตอร์ที่เซฟไว้ และ Sync ----------

/** อยู่ในสถานะ login ไหม (มีปุ่มข้อมูลบัญชีแทนปุ่ม Login with PoE) */
function fbLoginState() {
  const info = document.getElementById('loginSessionInfo');
  return { loggedIn: !!(info && info.offsetParent !== null) };
}

/** เปิดหน้า My Filters แล้วกด Load ของฟิลเตอร์ที่ชื่อตรง (Load แค่เปิดเข้าหน้าแก้ ยังไม่เซฟ) */
async function fbLoadSaved(name) {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const nav = document.getElementById('navBarBtnMyFilters');
  if (!nav) return { ok: false, error: 'ไม่พบเมนู My Filters (ยังไม่ได้ login?)' };
  nav.click();
  let rows = [];
  for (let i = 0; i < 30; i++) {
    rows = [...document.querySelectorAll('[id^=poeProfileSaveStateContainer]:not([id*=Outer])')];
    if (rows.length) break;
    await sleep(300);
  }
  const names = rows.map((r) => { const l = r.querySelector('[id^=profileSaveStateName]'); return l ? l.textContent.trim() : ''; });
  const idx = names.indexOf(name);
  if (idx < 0) return { ok: false, error: `ไม่พบฟิลเตอร์ชื่อ "${name}" ใน My Filters (มี: ${names.join(', ') || 'ไม่มี'})`, names };
  const load = [...rows[idx].querySelectorAll('button')].find((b) => b.innerText.trim() === 'Load');
  if (!load) return { ok: false, error: 'ไม่พบปุ่ม Load' };
  load.click();
  // รอให้หน้าแก้ฟิลเตอร์พร้อม
  for (let i = 0; i < 60; i++) {
    await sleep(500);
    const cust = document.getElementById('navBarBtncustomize');
    const busy = [...document.querySelectorAll('label')].some((l) => l.offsetParent && /Initializing FilterBlade|Loading/i.test(l.textContent));
    if (cust && cust.offsetParent && !busy) return { ok: true, names };
  }
  return { ok: false, error: 'โหลดฟิลเตอร์ไม่เสร็จ' };
}

/** ไปหน้า Export ขั้น 2 แล้วอ่านตัวเลือกปลายทาง Sync (ยังไม่กดอะไรที่เซฟ) */
async function fbOpenExport() {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const nav = document.getElementById('navBarBtndownload');
  if (!nav) return { ok: false, error: 'ไม่พบเมนู Export' };
  nav.click();
  for (let i = 0; i < 80; i++) {
    await sleep(300);
    const sel = document.getElementById('dlScreen_SelectSyncTargetsync');
    const tile = document.getElementById('dlScreen_SyncContent');
    if (sel && tile && sel.offsetParent !== null) {
      const targets = [...sel.options].map((o) => ({ value: o.value, text: o.text.trim() }));
      // รายชื่อปลายทางโหลดจากบัญชี PoE ทีหลัง: รอจนไม่ใช่ "Loading..."
      if (targets.length && !targets.some((t) => t.value === 'null' || /^Loading/i.test(t.text))) return { ok: true, targets };
    }
    const nameInput = document.getElementById('popUpSaveStateInput_save_state_namedlScreen');
    if (nameInput && nameInput.offsetParent !== null) return { ok: false, error: 'ฟิลเตอร์นี้ยังไม่ได้เซฟ (หน้า Export ถามชื่อ) ให้โหลดฟิลเตอร์ที่เซฟไว้ก่อน' };
  }
  return { ok: false, error: 'เปิดหน้า Export ขั้นที่ 2 ไม่สำเร็จ หรือรายชื่อปลายทาง Sync โหลดไม่เสร็จ' };
}

/** เลือกปลายทาง แล้วกด "Save & Upload once" รอจนถึงขั้น Finish */
async function fbSaveAndUpload(target) {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const sel = document.getElementById('dlScreen_SelectSyncTargetsync');
  const tile = document.getElementById('dlScreen_SyncContent');
  if (!sel || !tile) return { ok: false, error: 'ไม่พบปุ่ม Save & Upload once' };
  if (![...sel.options].some((o) => o.value === target)) return { ok: false, error: 'ไม่พบปลายทาง Sync ที่เลือกไว้' };
  sel.value = target;
  sel.dispatchEvent(new Event('change', { bubbles: true }));
  await sleep(300);
  tile.click();
  const texts = [];
  for (let i = 0; i < 80; i++) {
    await sleep(500);
    const modal = [...document.querySelectorAll('.ModalBox_Content')].find((m) => m.offsetParent !== null);
    if (modal) texts.push(modal.innerText.trim().replace(/\s+/g, ' ').slice(0, 200));
    const finish = [...document.querySelectorAll('*')].find((e) => e.offsetParent !== null && e.children.length === 0 && /successfully (uploaded|synced)|upload(ed)? successful|sync(ed)? successful/i.test(e.textContent));
    if (finish) return { ok: true, message: finish.textContent.trim().slice(0, 200), texts };
    const err = [...document.querySelectorAll('*')].find((e) => e.offsetParent !== null && e.children.length === 0 && /(error|failed|unable to)/i.test(e.textContent) && e.textContent.length < 300);
    if (err) return { ok: false, error: err.textContent.trim().slice(0, 200), texts };
  }
  return { ok: null, error: 'ไม่เห็นข้อความยืนยันผล Sync ภายใน 40 วินาที', texts };
}

module.exports.fbLoginState = fbLoginState;
module.exports.fbLoadSaved = fbLoadSaved;
module.exports.fbOpenExport = fbOpenExport;
module.exports.fbSaveAndUpload = fbSaveAndUpload;
