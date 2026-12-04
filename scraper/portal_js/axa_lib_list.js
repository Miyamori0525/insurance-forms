// AXA 安盛 AXA360 — New E-Library（SharePoint 經 Files Connect 連線）
// 先由 Claude 把已登入的分頁打開到：文件 → 連線的來源 New E-Library → Life Business → 表格
// （只進 E-Library；「我所擁有」等頁面有客戶保單通知，不要碰。）
// 再執行這個腳本：它在背景逐個打開「表格」下的子資料夾（只用畫面上的點擊和捲動），
// 讀取頁面本身收到的清單資料（標題、修改日期），跟上次記錄比對。
// 立即返回；之後用 window.__axalib 查看進度（phase / folders / error），完成時 phase === 'done'。
// 判斷更新：SharePoint 的修改日期。
// __MANIFEST__ 由 Claude 換成 {"rec|field": "日期", ...}（python scraper/portal_import.py manifest AXA）
(() => {
  const MANIFEST = __MANIFEST__;
  const ROOT = '表格';
  // 不收的子資料夾：Bulletin（歷年通告，約 500 份，不是表格）、表格填寫短片（影片）
  const SKIP = /^(Bulletin|Form Filling Video)$/i;
  if (window.__axalib && window.__axalib.phase === 'running') return { error: '已在執行中' };
  const S = window.__axalib = { phase: 'running', folders: [], rows: [], error: null };
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const deep = () => { const all = []; const walk = r => r.querySelectorAll('*').forEach(e => { if (e.shadowRoot) walk(e.shadowRoot); all.push(e); }); walk(document); return all; };

  // 頁面自己載入清單時（getItems）收到的資料，存一份來讀
  if (!window.__axalibHook) {
    window.__axalibHook = true; window.__axalibResp = [];
    const X = XMLHttpRequest.prototype.open;
    XMLHttpRequest.prototype.open = function (m, u, ...a) {
      if (/getItems/.test(u)) this.addEventListener('load', () => window.__axalibResp.push(this.responseText));
      return X.call(this, m, u, ...a);
    };
  }
  const records = () => {
    const out = new Map();
    const walk = o => {
      if (!o || typeof o !== 'object') return;
      if (o.apiName === 'ContentHubItem' && o.fields && o.fields.Id) {
        const f = k => (o.fields[k] || {}).value;
        out.set(f('ExternalId') || f('Id'), { id: f('Id'), ext: f('ExternalId'), title: f('Title') || f('Name'),
          folder: !!f('IsFolder'), modified: f('LastModifiedDate'), ftype: f('FileExtension') || f('FileType') });
      }
      for (const k in o) walk(o[k]);
    };
    for (const t of window.__axalibResp) { try { walk(JSON.parse(t)); } catch (e) {} }
    return [...out.values()];
  };
  const header = () => { const h = deep().find(e => /^H1$/.test(e.tagName) || (e.classList && e.classList.contains('slds-page-header__title'))); return h ? h.textContent.trim() : ''; };
  const rowCount = () => deep().filter(e => e.tagName === 'TR').length;
  const loadAll = async () => {
    for (let w = 0; w < 30 && rowCount() < 2; w++) await sleep(500);
    const sc = deep().find(e => e.classList && e.classList.contains('uiScroller'));
    let same = 0, n = rowCount();
    for (let i = 0; i < 60 && same < 3; i++) {
      if (sc) { sc.scrollTop = sc.scrollHeight; sc.dispatchEvent(new Event('scroll')); }
      await sleep(1500);
      const m = rowCount(); same = m === n ? same + 1 : 0; n = m;
    }
  };
  // 進入資料夾：點擊清單中那一行的連結；返回：點擊頁頂麵包屑
  const open = async name => {
    window.__axalibResp = [];
    const a = deep().find(e => e.tagName === 'A' && !e.closest('nav') && e.textContent.replace(/\s+/g, ' ').trim() === '文件庫 ' + name)
           || deep().find(e => e.tagName === 'A' && !e.closest('nav') && e.textContent.trim().endsWith(name) && e.closest('tr'));
    if (!a) throw new Error('找不到資料夾：' + name);
    a.click(); await sleep(2500); await loadAll();
  };
  const back = async name => {
    window.__axalibResp = [];
    const a = deep().filter(e => e.tagName === 'A' && e.textContent.trim() === name && !e.closest('tr')).pop();
    if (!a) throw new Error('找不到返回連結：' + name);
    a.click(); await sleep(2500); await loadAll();
  };
  const fmt = iso => { const d = new Date(iso || 0); return d.getTime() ? `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}/${d.getFullYear()}` : '01/01/2000'; };
  const recKey = ext => { const p = String(ext).split(':'); return 'lib_' + (p.length >= 5 ? p[p.length - 2].slice(0, 8) + '_' + p[p.length - 1] : String(ext).replace(/[^A-Za-z0-9]/g, '').slice(-24)); };

  const walkFolder = async path => {
    const here = records();
    if (!here.length) throw new Error('讀不到清單：' + path.join('／'));
    S.folders.push(`${path.join('／')}（${here.filter(r => !r.folder).length}）`);
    for (const r of here.filter(r => !r.folder))
      S.rows.push({ cat: path.slice(1).join('／') || ROOT, title: r.title.replace(/\.(pdf|docx?|xlsx?)$/i, '').replace(/\s+/g, ' ').trim(),
        date: fmt(r.modified), files: [{ rec: recKey(r.ext), field: 'pdf', id: r.id, label: r.title }] });
    for (const f of here.filter(r => r.folder && !SKIP.test(r.title.trim()))) {
      await open(f.title);
      await walkFolder([...path, f.title]);
      await back(path[path.length - 1]);
    }
  };

  (async () => {
    try {
      if (header() !== ROOT && !deep().some(e => e.tagName === 'A' && e.textContent.trim() === 'Life Business'))
        throw new Error('請先打開 文件 → New E-Library → Life Business → 表格');
      window.__axalibResp = [];
      // 重新載入目前（表格）清單，讓 hook 收到資料
      await back('Life Business'); await open(ROOT);
      await walkFolder([ROOT]);
      const keys = new Set(), need = [], added = [], updated = [];
      for (const r of S.rows) for (const f of r.files) {
        const k = f.rec + '|' + f.field; keys.add(k);
        if (!(k in MANIFEST)) { need.push(k); added.push(`${r.cat}／${r.title}`); }
        else if (MANIFEST[k] !== r.date) { need.push(k); updated.push(`${r.cat}／${r.title}`); }
      }
      const removed = Object.keys(MANIFEST).filter(k => k.startsWith('lib_') && !keys.has(k));
      Object.assign(S, { need, added, updated, removedCount: removed.length, done: 0, failed: [], running: false, phase: 'done' });
    } catch (e) { S.error = String(e.message || e); S.phase = 'error'; }
  })();
  return { started: true };
})()
