// 保誠 PRU 保誠資料庫（pil.prudential.com.hk，由 salesforce.prudential.com.hk 營銷系統登入後進入）：在已登入的 PIL 頁面執行。
// 讀取各部門的「表格」頁（保單行政、核保、理賠、繳費、客戶服務、經紀業務），收集頁面上的 PDF，
// 用伺服器提供的「最後修改日期」判斷有沒有更新。只讀表格頁，不會打開客戶或保單頁面。
// __MANIFEST__ 由 Claude 換成 {"rec|field": "日期", ...}（python scraper/portal_import.py manifest PRU）
// 立即返回；之後用 window.__pru 查看進度（scanning / rows / added / updated / removedCount / error）。
(() => {
  const MANIFEST = __MANIFEST__;
  const PAGES = [
    ['Policy Administrations', 'PA000105', '保單服務'],
    ['Underwriting', 'UI000018', '新造業務 - 核保表格'],
    ['Broker and IFA', 'BIT000021', '新造業務 - 核保表格'],
    ['Customer Service', 'CS000040', '新造業務 - 投保聲明'],
    ['Broker and IFA', 'BIT000142', '新造業務 - 財務資料'],
    ['Underwriting', 'UI000016', '核保 - 問卷'],
    ['Underwriting', 'UI000271', '核保 - 問卷'],
    ['Claims', 'CL000077', '索償'],
    ['Cashier', 'CA000101', '繳費'],
  ];
  const S = window.__pru = { scanning: true, rows: [], pages: {}, need: [], done: 0, failed: [], running: false };
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const clean = s => String(s || '').replace(/[​ ]/g, ' ').replace(/\s+/g, ' ').trim();
  const hex = async s => [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)))]
    .map(b => b.toString(16).padStart(2, '0')).join('').slice(0, 16);
  const isDoc = a => a.host === location.host && /\.(pdf|docx?|xlsx?)$/i.test(decodeURIComponent(a.pathname));

  // 名稱整理成「中文 - English」（網站會拆成中文主標題＋英文副標題）
  const CJK = /[一-鿿]/;
  function splitZhEn(name) {
    const i = name.search(CJK);
    if (i < 0) return ['', name];
    if (i > 0 && /^[A-Za-z0-9]/.test(name)) return [name.slice(i).trim(), name.slice(0, i).trim()];   // English 中文
    let j = name.length - 1;                                                       // 中文 English
    while (j >= 0 && !CJK.test(name[j])) j--;
    while (j + 1 < name.length && /[\]）)」』】]/.test(name[j + 1])) j++;
    return [name.slice(0, j + 1).trim(), name.slice(j + 1).trim()];
  }
  function titleOf(name, tag, stem) {
    const [zh, en] = splitZhEn(name);
    if (!zh) return (tag ? `${name || stem} - ${stem}` : name || stem).slice(0, 160);
    if (tag) return `${zh}${tag} - ${stem}`.slice(0, 160);
    return (en ? `${zh} - ${en}` : zh).slice(0, 160);
  }

  async function readPage(dept, id) {
    const f = document.createElement('iframe');
    f.style.cssText = 'position:fixed;left:-9999px;top:0;width:1200px;height:900px';
    f.src = `/v2/zh/${encodeURIComponent(dept)}/${id}`;
    document.body.append(f);
    await new Promise(r => { f.onload = r; });
    let last = -1, same = 0, d;
    for (let i = 0; i < 60 && same < 4; i++) {      // 等頁面內容載入完、連結數目穩定
      await sleep(500);
      d = f.contentDocument;
      const n = [...d.querySelectorAll('a[href]')].filter(isDoc).length;
      same = n > 0 && n === last ? same + 1 : 0; last = n;
    }
    const out = [];
    // 頁面底部的「原始檔案庫」（類型／名稱／修改時間／檔案大小）有大量舊版本：頁面另有表格清單時就不要它
    const isLib = a => { const t = a.closest('table'); return !!t && /檔案大小|修改時間/.test(t.rows[0] ? t.rows[0].innerText : ''); };
    const docs = [...d.querySelectorAll('a[href]')].filter(isDoc);
    const listed = docs.filter(a => !isLib(a));
    for (const a of listed.length ? listed : docs) {
      const tr = a.closest('tr'), table = a.closest('table'), tds = tr ? [...tr.children] : [];
      const at = tds.findIndex(td => td.contains(a));
      const stem = clean(a.textContent).replace(/\.(pdf|docx?|xlsx?)$/i, '').trim() ||
        decodeURIComponent(a.pathname.split('/').pop()).replace(/\.[^.]+$/, '');
      // 表格名稱欄（中英對照）：PDF 所在欄之前、由左數起第一個有文字（沒有連結）的欄；單欄小表就用表頭
      // 同一行、PDF 之前有文字的欄；類別欄（很短，如「醫療 Medical」）和備註（句子）只在沒有別的選擇時才用
      const cand = tds.slice(0, Math.max(at, 0)).filter(c => !c.querySelector('a[href]')).map(c => clean(c.innerText)).filter(Boolean);
      const good = cand.filter(t => t.length >= 15 && !/。|^請|^please/i.test(t));
      let name = good[0] || cand.find(t => !/。|^請|^please/i.test(t)) || '';
      if (!name && tds.length === 1 && table && table.rows[0] !== tr) name = clean(table.rows[0].innerText);
      const extra = /guide|guideline|指南/i.test(stem) ? '（使用指南）' : /important|重要事項|notes?\b/i.test(stem) ? '（重要事項）' : '';
      // 同一行的第一份文件是表格本身，其餘（使用指南、重要事項等）是附件
      const first = tr ? [...tr.querySelectorAll('a[href]')].filter(isDoc)[0] === a : true;
      const main = first && !extra && tds.length > 1;
      out.push({ path: a.pathname, href: a.href, title: titleOf(name, main ? '' : (extra || '（附件）'), stem),
                 label: stem, ext: (a.pathname.match(/\.([a-z]+)$/i) || [, 'pdf'])[1].toLowerCase() });
    }
    f.remove();
    return out;
  }

  (async () => {
    try {
      const seen = new Set();
      for (const [dept, id, cat] of PAGES) {
        const items = await readPage(dept, id);
        S.pages[id] = items.length;
        for (const it of items) {
          if (seen.has(it.path)) continue;
          seen.add(it.path);
          let date = '01/01/2000';
          try {
            const h = await fetch(it.href, { method: 'HEAD', credentials: 'include' });
            const lm = h.headers.get('last-modified');
            if (lm) { const t = new Date(lm); date = `${String(t.getDate()).padStart(2, '0')}/${String(t.getMonth() + 1).padStart(2, '0')}/${t.getFullYear()}`; }
          } catch (e) {}
          S.rows.push({ date, cat, title: it.title, page: id,
                        files: [{ rec: await hex(it.path), field: 'file', ext: it.ext, link: it.href, label: it.label }] });
          await sleep(300);
        }
      }
      if (S.rows.length < 20) throw new Error(`只找到 ${S.rows.length} 份，資料庫可能已改版或未登入`);
      const keys = new Set(); S.added = []; S.updated = [];
      for (const r of S.rows) for (const f of r.files) {
        const k = f.rec + '|' + f.field; keys.add(k);
        if (!(k in MANIFEST)) { S.need.push(k); S.added.push(`${r.cat}／${r.title}`); }
        else if (MANIFEST[k] !== r.date) { S.need.push(k); S.updated.push(`${r.cat}／${r.title}`); }
      }
      S.removedCount = Object.keys(MANIFEST).filter(k => !keys.has(k)).length;
    } catch (e) { S.error = String(e.message || e); }
    S.scanning = false;
  })();
  return { started: true, pages: PAGES.length };
})()
