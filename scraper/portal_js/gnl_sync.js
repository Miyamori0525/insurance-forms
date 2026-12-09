// 忠意 Generali GenConnect（genconnect.generali.com.hk）：在「已登入」的分頁、首頁畫面執行。
// 只用畫面上的按鈕：打開 資源下載中心 → 新生意 / 保單服務 / 索賠，逐個資料夾、逐個表格點開，
// 表格由網頁自己載入；腳本只把網頁載入的檔案存一份到「下載」資料夾。不會自己呼叫 API、不會用登入憑證。
// GenConnect 沒有發佈日期，所以用檔案內容（SHA-256）判斷有沒有更新：只存新增或內容改變的表格。
// 不會打開客戶或保單頁面。
// __MANIFEST__ 由 Claude 換成 {"rec|field": "內容指紋", ...}（python scraper/portal_import.py manifest GENERALI）
// 在背景執行；用 window.__gnl 查看進度（phase / done / total / saved / failed / finished / result）。
(() => {
  const MANIFEST = __MANIFEST__;
  const TOPS = ['新生意', '保單服務', '索賠'];
  if (window.__gnl && window.__gnl.running) return { error: '已在執行中' };
  const S = window.__gnl = { running: true, finished: false, phase: '讀取清單', done: 0, total: 0, saved: [], failed: [], rows: [] };
  const sleep = ms => new Promise(r => setTimeout(r, ms));

  // 記下網頁自己載入的表格檔案（只讀回應內容，不改動請求）
  if (!window.__gnlHook) {
    window.__gnlHook = true;
    const open = XMLHttpRequest.prototype.open, send = XMLHttpRequest.prototype.send;
    XMLHttpRequest.prototype.open = function (m, u) { this.__u = String(u); return open.apply(this, arguments); };
    XMLHttpRequest.prototype.send = function () {
      if (/\/api\/protected\/resources\/./.test(this.__u))
        this.addEventListener('load', () => { window.__gnlBlob = { at: Date.now(), status: this.status, blob: this.response }; });
      return send.apply(this, arguments);
    };
  }

  const heads = () => { const hs = [...document.querySelectorAll('h1,h2,h3,h4,h5,h6')];
    const i = hs.findIndex(h => /^您好/.test(h.textContent.trim())); return hs.slice(i + 1).filter(h => h.offsetParent); };
  const title = () => heads()[0]?.textContent.trim();
  const items = () => heads().slice(1);
  const clean = s => s.textContent.trim().replace(/\s+/g, ' ');
  const isFile = n => /\.(pdf|docx?|xlsx?|pptx?|jpe?g|png|zip)$/i.test(n);
  const back = async () => { const t = title(); const b = document.querySelector('img[src*="iconBack"]');
    (b.closest('button,a,div') || b).click(); for (let i = 0; i < 25 && title() === t; i++) await sleep(200); await sleep(300); };
  const open = async name => { const t = title(); const h = items().find(h => clean(h) === name); if (!h) return false;
    h.click(); for (let i = 0; i < 25 && title() === t; i++) await sleep(200); await sleep(400); return title() !== t; };
  const hex = async buf => [...new Uint8Array(await crypto.subtle.digest('SHA-256', buf))].map(b => b.toString(16).padStart(2, '0')).join('');
  const save = (blob, name) => { const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name;
    document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 60000); };
  const today = (d => `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}/${d.getFullYear()}`)(new Date());

  (async () => {
    // 1. 回到資源下載中心最上層
    for (let i = 0; i < 6 && title() !== '資源下載中心'; i++) {
      if (document.querySelector('img[src*="iconBack"]')?.offsetParent) await back();
      else { const tile = [...document.querySelectorAll('h1,h2,h3,h4,h5,h6')].find(h => h.textContent.trim() === '資源下載中心' && h.offsetParent);
             if (!tile) break; tile.click(); await sleep(2500); }
    }
    if (title() !== '資源下載中心') throw new Error('找不到「資源下載中心」，請先回到 GenConnect 首頁');

    // 2. 逐個資料夾點開；遇到表格就點開，讓網頁自己載入
    const walk = async path => {
      const names = items().map(clean);
      for (const n of names) {
        if (isFile(n)) {
          S.total++;
          // 點開表格後清單會重新載入，可能暫時找不到下一項：等一下再找
          let h;
          for (let i = 0; i < 30 && !(h = items().find(h => clean(h) === n)); i++) await sleep(300);
          if (!h) { S.failed.push(path.join(' - ') + '／' + n + '（找不到項目）'); S.done++; continue; }
          const before = window.__gnlBlob?.at || 0;
          h.click();
          for (let i = 0; i < 60 && (window.__gnlBlob?.at || 0) === before; i++) await sleep(250);
          const got = window.__gnlBlob;
          const cat = path.join(' - '), titleTxt = n.replace(/\.[A-Za-z0-9]{2,5}$/, '');
          const keySrc = new TextEncoder().encode(path.join('/') + '/' + n);
          const rec = (await hex(keySrc)).slice(0, 16);
          const row = { cat, title: titleTxt, date: today, files: [{ rec, field: 'pdf', label: n }] };
          S.rows.push(row);
          try {
            if (!got || got.at === before || got.status !== 200 || !(got.blob instanceof Blob) || got.blob.size < 100) throw new Error('no file');
            const hash = (await hex(await got.blob.arrayBuffer())).slice(0, 32);
            row.files[0].hash = hash;
            const k = rec + '|pdf';
            if (MANIFEST[k] !== hash) {
              const ext = (n.match(/\.[A-Za-z0-9]{2,5}$/) || ['.pdf'])[0].toLowerCase();
              save(got.blob, `GENERALI§${rec}§pdf${ext}`);
              S.saved.push(k);
            }
          } catch (e) { S.failed.push(cat + '／' + n); }
          S.done++;
          await sleep(1500);   // 慢慢來，不要給系統太大負擔
        } else if (path.length < 5 && await open(n)) {
          await walk([...path, n]);
          await back();
        }
      }
    };
    S.phase = '逐個表格檢查';
    for (const top of TOPS) {
      if (!(await open(top))) { S.failed.push(top + '（打不開）'); continue; }
      await walk([top]);
      await back();
    }

    // 3. 清單
    const keys = new Set(S.rows.map(r => r.files[0].rec + '|pdf'));
    const list = { company: 'GENERALI', at: new Date().toISOString(), downloaded: S.saved, rows: S.rows };
    save(new Blob([JSON.stringify(list)], { type: 'application/json' }), 'GENERALI§list.json');
    S.result = { total: S.total, savedNewOrChanged: S.saved.length,
                 added: S.saved.filter(k => !(k in MANIFEST)).length, updated: S.saved.filter(k => k in MANIFEST).length,
                 removedCount: Object.keys(MANIFEST).filter(k => !keys.has(k)).length, failed: S.failed };
  })().catch(e => { S.result = { error: String(e.message || e) }; })
     .finally(() => { S.running = false; S.finished = true; S.phase = '完成'; });
  return { started: true };
})()
