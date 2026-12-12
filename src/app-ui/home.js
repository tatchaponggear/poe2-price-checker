'use strict';
const $ = (id) => document.getElementById(id);

async function refresh() {
  const s = await appApi.state();
  $('price').textContent = s.priceLine;
  $('price').className = 'statusline' + (s.fallback ? ' warn' : '');
  for (const m of ['local', 'filterblade']) {
    const on = s.mode === m;
    $(`mode-${m}`).classList.toggle('active', on);
    $(`tag-${m}`).textContent = on ? 'กำลังใช้' : 'ไม่ได้ใช้';
    document.querySelector(`[data-use="${m}"]`).disabled = on;
    document.querySelector(`[data-use="${m}"]`).textContent = on ? 'กำลังใช้แบบนี้' : 'ใช้แบบนี้';
  }
  $('st-local').textContent = s.localLine;
  $('st-filterblade').textContent = s.fbLine;
}

document.querySelectorAll('[data-use]').forEach((b) => b.addEventListener('click', async () => {
  await appApi.setMode(b.dataset.use);
  await refresh();
  appApi.openSettings(b.dataset.use);
}));
document.querySelectorAll('[data-open]').forEach((b) => b.addEventListener('click', () => appApi.openSettings(b.dataset.open)));
appApi.onState(refresh);
appApi.onFbStatus(refresh);
refresh();
