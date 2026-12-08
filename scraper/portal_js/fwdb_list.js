// 富衛 FWD（百慕達，Brokerage-HK 帳號）Agency Portal（irisplus.fwd.com.hk）：在「已登入 FWD 帳號」的任何 irisplus 頁面執行。
// 注意：同一個網址用「大都會」帳號（Assurance (Policy)）登入時看不到這些分類，那邊用 fwd_list.js。
// 讀取 表格 (Brokerage) 的 新生意／保單服務／理賠，以及文件集裡的營運指引。只讀表格清單，不會打開客戶或保單頁面。
// __MANIFEST__ 由 Claude 換成 {"rec|field": "日期", ...}（python scraper/portal_import.py manifest FWDB）
(async () => {
  const MANIFEST = __MANIFEST__;
  // 分類編號: [rootcat, 網站上的類別名稱]
  const CATS = {
    3912: [3873, '新生意 - 一般表格'], 3875: [3873, '新生意 - 財務及保費'], 3877: [3873, '新生意 - 醫療表格及問卷'],
    3879: [3873, '新生意 - 職業、危險活動、居留及旅遊問卷'], 3882: [3873, '新生意 - 內地或非香港人士'],
    2682: [3873, '新生意 - 特定產品及附約'], 7662: [3873, '新生意 - 專業投資者'], 3901: [3873, '新生意'],
    3903: [3873, '保單服務'], 5707: [3873, '保單服務 - 資本投資者入境計劃'],
    3906: [3873, '理賠 - 醫療索償'], 7883: [3873, '理賠 - 無憂出院免找數服務'], 3905: [3873, '理賠 - 死亡索償'],
    3907: [3873, '理賠 - 嚴重疾病索償'], 3908: [3873, '理賠 - 意外索償'], 3909: [3873, '理賠 - 完全永久傷殘保障索償'],
    3910: [3873, '理賠 - 保費豁免及父母保障索償'], 3911: [3873, '理賠 - 入息保障及懷孕保障索償'], 7882: [3873, '理賠 - 其他表格'], 3904: [3873, '理賠'],
    2480: [328, '營運指引 - 新投保'], 3606: [328, '營運指引 - 產品配對指南'], 7528: [328, '營運指引 - 保單服務'], 3574: [328, '營運指引 - 索償'],
  };
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const page = async (id, root, p) => {
    const r = await fetch(`/wp-admin/admin-ajax.php?juwpfisadmin=false&action=wpfd&task=files.display&view=files&id=${id}&rootcat=${root}&page=${p}&orderCol=modified_time&orderDir=desc`, { credentials: 'include' });
    if (!r.ok) throw new Error('清單讀取失敗 ' + r.status);
    return (await r.json()).files || [];
  };
  const rows = [], seen = new Set(); let bytes = 0;
  try {
    for (const [id, [root, cat]] of Object.entries(CATS)) {
      for (let p = 1; p <= 40; p++) {
        const fl = await page(id, root, p);
        const fresh = fl.filter(f => !seen.has(f.ID));
        if (!fresh.length) break;
        for (const f of fresh) {
          seen.add(f.ID);
          const m = String(f.modified || '').match(/^(\d{2})-(\d{2})-(\d{4})/);
          bytes += Number(f.size) || 0;
          rows.push({ date: m ? `${m[1]}/${m[2]}/${m[3]}` : '01/01/2000', cat, title: f.post_title.trim().replace(/\s+/g, ' '),
                      files: [{ rec: String(f.ID), field: 'file', ext: f.ext, link: f.linkdownload, label: f.post_title }] });
        }
        await sleep(500);
      }
    }
  } catch (e) { return { error: '未登入富衛 FWD 帳號，或文件集已改版：' + e.message }; }
  if (rows.length < 50) return { error: `只找到 ${rows.length} 份，可能登入了大都會帳號，或文件集已改版` };

  const keys = new Set(), need = [], added = [], updated = [];
  for (const r of rows) for (const f of r.files) {
    const k = f.rec + '|' + f.field; keys.add(k);
    if (!(k in MANIFEST)) { need.push(k); added.push(`${r.cat}／${r.title}`); }
    else if (MANIFEST[k] !== r.date) { need.push(k); updated.push(`${r.cat}／${r.title}`); }
  }
  const removed = Object.keys(MANIFEST).filter(k => !keys.has(k));
  const byCat = {}; for (const r of rows) byCat[r.cat] = (byCat[r.cat] || 0) + 1;
  window.__fwdb = { rows, need, done: 0, failed: [], running: false };
  return { total: rows.length, mb: +(bytes / 1048576).toFixed(1), byCat, needDownload: need.length, addedCount: added.length, added: added.slice(0, 40), updated, removedCount: removed.length };
})()
