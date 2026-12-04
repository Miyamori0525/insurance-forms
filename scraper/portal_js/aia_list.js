// 友邦 IFA & Broker Corner：在「已登入」的 www3.aia.com.hk/IFA/ 任何頁面執行。
// 讀取 Resource Center → Forms Download（/IFA/formDownload.do），列出香港版表格，跟上次記錄比對。
// 只讀表格下載頁，不會打開客戶或保單頁面。澳門版（5.x）不收錄。
// 版本號 MMYY（例如 0326 = 2026 年 3 月）當作發佈日期 01/03/2026，用來判斷有沒有更新。
// __MANIFEST__ 由 Claude 換成 {"rec|field": "日期", ...}（python scraper/portal_import.py manifest AIA）
(async () => {
  const MANIFEST = __MANIFEST__;
  const r = await fetch('/IFA/formDownload.do', { credentials: 'include', cache: 'no-store' });
  const html = new TextDecoder('big5').decode(await r.arrayBuffer());
  const d = new DOMParser().parseFromString(html, 'text/html');
  const key = d.querySelector('form[name=frm] [name=ANTI_CSRF_KEY]')?.value;
  if (r.status !== 200 || !key) return { error: '未登入友邦 IFA Corner，或表格下載頁已改版' };

  const txt = el => el.textContent.trim().replace(/\s+/g, ' ');
  const catOf = s =>
    /Macau/i.test(s) ? null :
    /Application Form/i.test(s) ? '新造業務 - 投保申請表' :
    /NB - Other/i.test(s) ? '新造業務 - 其他表格' :
    /Questionnaire/i.test(s) ? '新造業務 - 健康及嗜好問卷' :
    /Policy Service/i.test(s) ? '保單服務' :
    /Claims/i.test(s) ? '索償' :
    /Others/i.test(s) ? '其他' : s.replace(/^[\d.]+\s*/, '');

  let sec = '';
  const rows = [], seen = new Set(), recs = new Set(), odd = [];
  for (const tr of d.querySelectorAll('form[name=frm1] tr')) {
    if (tr.querySelector('.formDownloadTitle')) { sec = txt(tr); continue; }
    const a = tr.querySelector("a[onclick*='showform'],a[href*='showform']");
    if (!a) continue;
    const cat = catOf(sec);
    if (!cat) continue;
    const m = (a.getAttribute('onclick') || a.getAttribute('href')).match(/showform\('((?:[^'\\]|\\.)*)','((?:[^'\\]|\\.)*)'/);
    if (!m || seen.has(m[1])) continue;          // 同一份表格出現在多個類別：只收第一個
    seen.add(m[1]);
    const c = [...tr.cells].map(txt);
    const ver = (c[2] || '').match(/^(\d{2})(\d{2})$/);
    if (!ver) odd.push(m[1]);
    const rec = m[1].replace(/[^A-Za-z0-9()\-]/g, '_');
    if (recs.has(rec)) return { error: `表格編號重複：${m[1]}` };
    recs.add(rec);
    rows.push({ date: ver ? `01/${ver[1]}/20${ver[2]}` : '01/01/2000', cat, title: txt(a),
                files: [{ rec, field: 'pdf', fid: m[1], formName: m[2], label: m[1] }] });
  }
  if (rows.length < 100) return { error: `只找到 ${rows.length} 份，頁面可能已改版` };

  const keys = new Set(), need = [], added = [], updated = [];
  for (const row of rows) for (const f of row.files) {
    const k = f.rec + '|' + f.field; keys.add(k);
    if (!(k in MANIFEST)) { need.push(k); added.push(`${row.cat}／${row.title}`); }
    else if (MANIFEST[k] !== row.date) { need.push(k); updated.push(`${row.cat}／${row.title}`); }
  }
  const removed = Object.keys(MANIFEST).filter(k => !keys.has(k));
  window.__aia = { rows, need, key, done: 0, failed: [], running: false };
  return { total: rows.length, needDownload: need.length, added: added.length > 40 ? added.length : added,
           updated, removedCount: removed.length, noVersion: odd };
})()
