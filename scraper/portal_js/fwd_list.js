// 富衛 FWD Agency Portal（irisplus.fwd.com.hk）：在「已登入」的任何 irisplus 頁面執行。
// 讀取 資源站 → 文件集 → FWD Assurance (SP) 裡的「保單服務文件」及「索償表格」（文件集頁面自己用的同一個清單），
// 跟上次記錄比對。只讀表格清單，不會打開客戶或保單頁面。
// __MANIFEST__ 由 Claude 換成 {"rec|field": "日期", ...}（python scraper/portal_import.py manifest FWD）
(async () => {
  const MANIFEST = __MANIFEST__;
  const CATS = { 8577: '保單服務文件', 7886: '索償表格' };
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const page = async (id, p) => {
    const r = await fetch(`/wp-admin/admin-ajax.php?juwpfisadmin=false&action=wpfd&task=files.display&view=files&id=${id}&rootcat=328&page=${p}&orderCol=modified_time&orderDir=desc`, { credentials: 'include' });
    if (!r.ok) throw new Error('清單讀取失敗 ' + r.status);
    return (await r.json()).files || [];
  };
  const rows = [], seen = new Set();
  try {
    for (const [id, cat] of Object.entries(CATS)) {
      for (let p = 1; p <= 20; p++) {
        const fl = await page(id, p);
        const fresh = fl.filter(f => !seen.has(f.ID));
        if (!fresh.length) break;
        for (const f of fresh) {
          seen.add(f.ID);
          const m = String(f.modified || '').match(/^(\d{2})-(\d{2})-(\d{4})/);
          rows.push({ date: m ? `${m[1]}/${m[2]}/${m[3]}` : '01/01/2000', cat, title: f.post_title.trim().replace(/\s+/g, ' '),
                      files: [{ rec: String(f.ID), field: 'file', ext: f.ext, link: f.linkdownload, label: f.post_title }] });
        }
        await sleep(800);
      }
    }
  } catch (e) { return { error: '未登入富衛 Agency Portal，或文件集已改版：' + e.message }; }
  if (rows.length < 5) return { error: `只找到 ${rows.length} 份，文件集可能已改版` };

  const keys = new Set(), need = [], added = [], updated = [];
  for (const r of rows) for (const f of r.files) {
    const k = f.rec + '|' + f.field; keys.add(k);
    if (!(k in MANIFEST)) { need.push(k); added.push(`${r.cat}／${r.title}`); }
    else if (MANIFEST[k] !== r.date) { need.push(k); updated.push(`${r.cat}／${r.title}`); }
  }
  const removed = Object.keys(MANIFEST).filter(k => !keys.has(k));
  window.__fwd = { rows, need, done: 0, failed: [], running: false };
  return { total: rows.length, needDownload: need.length, added, updated, removedCount: removed.length };
})()
