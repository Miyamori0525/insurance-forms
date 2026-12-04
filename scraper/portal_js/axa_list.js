// AXA 安盛 AXA360（crm.axahk.digital）：先由 Claude 把已登入的分頁打開到
//   https://crm.axahk.digital/s/broker-communications?tabset-0faf6=d2b8b   （資源 → 其他資訊 → 表格）
// 再執行這個腳本。它會按「查看更多」直到全部表格顯示，列出全部表格，跟上次記錄比對。
// 只讀表格頁，不會打開客戶或保單頁面。
// 判斷更新：每個檔案的 Last-Modified 日期（只問日期，不下載內容）。
// __MANIFEST__ 由 Claude 換成 {"rec|field": "日期", ...}（python scraper/portal_import.py manifest AXA）
(async () => {
  const MANIFEST = __MANIFEST__;
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const deep = () => { const all = []; const walk = r => r.querySelectorAll('*').forEach(e => { if (e.shadowRoot) walk(e.shadowRoot); all.push(e); }); walk(document); return all; };
  const isFile = e => e.tagName === 'A' && /\/cms\/delivery\/media\//.test(e.getAttribute('href') || '');
  const count = () => deep().filter(isFile).length;

  // 1. 確保在「表格」分頁
  const tab = deep().find(e => e.getAttribute && e.getAttribute('role') === 'tab' && e.textContent.trim() === '表格');
  if (!tab) return { error: '找不到「表格」分頁：請先打開 資源 → 其他資訊 → 表格' };
  if (tab.getAttribute('aria-selected') !== 'true') { tab.click(); await sleep(3000); }
  for (let w = 0; w < 20 && !count(); w++) await sleep(500);

  // 2. 按「查看更多」直到全部顯示
  for (let i = 0; i < 80; i++) {
    const more = deep().find(e => e.tagName === 'BUTTON' && e.textContent.trim() === '查看更多' && e.offsetParent);
    if (!more) break;
    const before = count(); more.click();
    let n = before;
    for (let w = 0; w < 20 && n === before; w++) { await sleep(500); n = count(); }
    if (n === before) break;
    await sleep(1000);
  }

  // 3. 讀取
  let sec = '';
  const rows = [], seen = new Set();
  for (const e of deep()) {
    if (/^H[1-6]$/.test(e.tagName)) sec = e.textContent.trim();
    if (!isFile(e)) continue;
    const key = e.getAttribute('href').split('/').pop();
    if (seen.has(key)) continue; seen.add(key);
    rows.push({ cat: sec || '表格', title: e.textContent.trim().replace(/\s+/g, ' '),
                files: [{ rec: key.replace(/[^A-Za-z0-9\-]/g, '_'), field: 'pdf', key, label: key }] });
  }
  if (rows.length < 10) return { error: `只找到 ${rows.length} 份，頁面可能未載入完或已改版` };

  // 4. 每個檔案的修改日期（HEAD，不下載內容）
  for (const r of rows) {
    const f = r.files[0];
    const h = await fetch('/cms/delivery/media/' + f.key, { method: 'HEAD', credentials: 'include' });
    const d = new Date(h.headers.get('last-modified') || 0);
    r.date = d.getTime() ? `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}/${d.getFullYear()}` : '01/01/2000';
    await sleep(300);
  }

  // 5. 比對
  const keys = new Set(), need = [], added = [], updated = [];
  for (const r of rows) for (const f of r.files) {
    const k = f.rec + '|' + f.field; keys.add(k);
    if (!(k in MANIFEST)) { need.push(k); added.push(`${r.cat}／${r.title}`); }
    else if (MANIFEST[k] !== r.date) { need.push(k); updated.push(`${r.cat}／${r.title}`); }
  }
  const removed = Object.keys(MANIFEST).filter(k => !keys.has(k));
  window.__axa = { rows, need, done: 0, failed: [], running: false };
  return { total: rows.length, needDownload: need.length, added, updated, removedCount: removed.length };
})()
