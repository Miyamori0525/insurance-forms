// 忠意 Generali 公開表格頁（https://www.generali.com.hk/ZH_HK/claims_and_support/form，不用登入）：
// 官網自 2026-12-14 起以防機器人驗證擋住 GitHub 每日抓取（HTTP 403），所以每週在用戶自己的 Chrome 打開頁面核對一次。
// 先確認頁面正常顯示「表格下載」才執行；如出現驗證畫面，請用戶自己處理，不要代做或繞過。
// 在背景逐份讀取頁面上的 PDF 並計算指紋，不會存檔。遇到 403 / 429 立即停止。
// 用 window.__pub 查看進度：out = ["<網址 sha1 前 12 位> <內容 sha256 前 8 位>", ...]、titles、bad、fin。
// 然後跟 origin/main 的 docs/forms.json（company = GENERALI，id / sha256）比對。
// javascript_tool 每次只回傳約 1000 字：用 __pub.out.slice(0, 35).join(',') 和 .slice(35) 分開取回。
(() => {
  if (window.__pub && !window.__pub.fin) return { error: '已在執行中', done: window.__pub.out.length };
  const S = window.__pub = { out: [], titles: {}, bad: [], fin: false };
  const hex = async (alg, buf) => [...new Uint8Array(await crypto.subtle.digest(alg, buf))].map(x => x.toString(16).padStart(2, '0')).join('');
  const links = new Map();
  for (const a of document.querySelectorAll('a[href]')) {
    const u = a.href.split('#')[0];
    if (/\.pdf/i.test(u) && !links.has(u)) links.set(u, (a.closest('tr,li') || a).textContent.trim().replace(/\s+/g, ' ').slice(0, 100));
  }
  (async () => {
    for (const [u, title] of links) {
      const id = (await hex('SHA-1', new TextEncoder().encode(u))).slice(0, 12);
      S.titles[id] = title;
      try {
        const r = await fetch(u, { credentials: 'include' });
        if (!r.ok) { S.bad.push(id + ' ' + r.status); if (r.status === 403 || r.status === 429) break; continue; }
        const b = await r.arrayBuffer();
        if (new TextDecoder().decode(b.slice(0, 5)) !== '%PDF-') { S.bad.push(id + ' notpdf'); continue; }
        S.out.push(id + ' ' + (await hex('SHA-256', b)).slice(0, 8));
      } catch (e) { S.bad.push(id + ' ' + e.message); }
      await new Promise(r => setTimeout(r, 1000));   // 慢慢來，不要給官網太大負擔
    }
    S.fin = true;
  })();
  return { started: true, files: links.size };
})()
