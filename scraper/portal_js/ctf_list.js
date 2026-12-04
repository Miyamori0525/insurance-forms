// 周大福 B.O.S.S.：在「已登入」的主畫面（頂層視窗）執行。
// 打開「社區服務 → 下載資料庫」，列出全部文件，跟上次記錄比對。
// 只讀下載資料庫，不會打開客戶或保單頁面。
// __MANIFEST__ 由 Claude 換成 {"rec|field": "發佈日期", ...}（內部文件/.ctf_manifest.json）
(async () => {
  const MANIFEST = __MANIFEST__;
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const frame = n => window.frames[n];
  const txt = el => el.textContent.trim().replace(/\s+/g, ' ');
  const waitLoad = async (test, ms = 30000) => {
    const end = Date.now() + ms;
    while (Date.now() < end) {
      await sleep(400);
      try { const d = frame('content').document; if (d.readyState === 'complete' && test(d)) return d; } catch (e) {}
    }
    throw new Error('等候頁面逾時');
  };
  if (!frame('menu') || !frame('content')) return { error: '未登入 B.O.S.S. 或不在主畫面' };

  // 1. 打開下載資料庫
  // 選單項目是有 onclick 的 <tr>；選單頁會重新載入，所以每次都重新讀取 frame
  const byText = t => { const m = frame('menu').document;
    return [...m.querySelectorAll('[onclick]')].find(e => e.textContent.trim() === t)
        || [...m.querySelectorAll('a,td,span,div')].find(e => e.textContent.trim() === t); };
  let lib = byText('下載資料庫');
  if (!lib) { byText('社區服務')?.click(); await sleep(2000); lib = byText('下載資料庫'); }
  if (!lib) return { error: '找不到「下載資料庫」選單，B.O.S.S. 可能已改版' };
  const c0 = frame('content').document;
  lib.click();
  let d = await waitLoad(d => d !== c0 && d.querySelector('[name=categoryItem]'));

  // 2. 類別「全選」、日期由 2000-01-01 起，搜尋
  d.querySelector('[name=categoryItem]').selectedIndex = 0;
  d.querySelector('[name=crStart_dd]').value = '01';
  d.querySelector('[name=crStart_mm]').value = '01';
  d.querySelector('[name=crStart_yy]').value = '2000';
  const marker = d.querySelector("a[onclick*='broweFile']")?.getAttribute('onclick');
  const before = d;   // 要等「新」頁面載入，否則會讀到搜尋前的舊頁面
  [...d.querySelectorAll('input[type=button]')].find(b => b.value === '搜尋').click();
  d = await waitLoad(d => d !== before && d.querySelector('[name=page]') && d.querySelector('[name=crStart_yy]').value === '2000');
  const total = +((d.body.textContent.match(/記錄數目[^\d]*(\d+)/) || [])[1] || 0);
  const pages = d.querySelectorAll('[name=page] option').length;

  // 3. 逐頁讀取
  const parse = doc => {
    const rowOf = a => {
      for (let tr = a.closest('tr'); tr; tr = tr.parentElement && tr.parentElement.closest('tr'))
        if (tr.cells.length >= 7 && /^\d{2}\/\d{2}\/\d{4}$/.test(txt(tr.cells[0]))) return tr;
      return null;
    };
    const rows = new Map();
    for (const a of doc.querySelectorAll("a[onclick*='broweFile']")) {
      if (!/'Y'\)\s*;?\s*$/.test(a.getAttribute('onclick'))) continue;   // 'Y' = 跟日期同一行的檔名連結
      const tr = rowOf(a); if (!tr) continue;
      const m = a.getAttribute('onclick').match(/broweFile\('([^']+)','([^']+)','([^']+)'/);
      if (!rows.has(tr)) {
        const c = [...tr.cells].map(txt);
        rows.set(tr, { date: c[0], cat: c[1].replace(/\s*[-–]\s*/g, ' - ').replace(/(?<=[一-鿿])\s+(?=[一-鿿])/g, ''),
                       title: c[2], files: [] });
      }
      rows.get(tr).files.push({ rec: m[1], field: m[2], data: m[3], label: (a.title || txt(a)).trim() });
    }
    return [...rows.values()];
  };
  let all = parse(d);
  for (let p = 2; p <= pages; p++) {
    await sleep(1500);   // 慢慢翻頁，不要給系統太大負擔
    const first = d.querySelector("a[onclick*='broweFile']")?.getAttribute('onclick');
    const sel = d.querySelector('[name=page]'); sel.selectedIndex = p - 1; sel.dispatchEvent(new Event('change'));
    const prev = d;
    d = await waitLoad(d => { const f = d.querySelector("a[onclick*='broweFile']")?.getAttribute('onclick'); return d !== prev && f && f !== first; });
    all = all.concat(parse(d));
  }
  if (all.length !== total) return { error: `數目對不上：找到 ${all.length} 份，系統顯示 ${total} 份`, total };

  // 4. 比對
  const keys = new Set(), need = [], added = [], updated = [];
  for (const r of all) for (const f of r.files) {
    const k = f.rec + '|' + f.field; keys.add(k);
    if (!(k in MANIFEST)) { need.push(k); added.push(`${r.cat}／${r.title}`); }
    else if (MANIFEST[k] !== r.date) { need.push(k); updated.push(`${r.cat}／${r.title}`); }
  }
  const removed = Object.keys(MANIFEST).filter(k => !keys.has(k));
  window.__ctf = { rows: all, need, done: 0, failed: [], running: false };
  return { total, pages, needDownload: need.length, added, updated, removedCount: removed.length };
})()
