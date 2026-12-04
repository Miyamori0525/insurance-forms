// AXA 安盛 AXA360：在 axa_list.js 之後執行（同一個已登入的分頁）。
// 在背景逐個下載需要更新的表格到 Chrome 的「下載」資料夾，檔名為 AXA§<rec>§pdf.<副檔名>，
// 最後再下載 AXA§list.json（全部表格清單），供 internal_tools.py update 整理。
// 立即返回；之後用 window.__axa 查看進度（done / need.length / failed / finished）。
(() => {
  const S = window.__axa;
  if (!S) return { error: '請先執行 axa_list.js' };
  if (S.running) return { error: '已在下載中', done: S.done, of: S.need.length };
  S.running = true; S.finished = false;
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const save = (blob, name) => {
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name;
    document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 60000);
  };
  const EXT = { 'application/pdf': '.pdf', 'application/msword': '.doc', 'application/vnd.ms-excel': '.xls',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document': '.docx',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': '.xlsx' };
  const byKey = {};
  for (const r of S.rows) for (const f of r.files) byKey[f.rec + '|' + f.field] = f;
  (async () => {
    for (const k of S.need) {
      const f = byKey[k];
      try {
        const r = await fetch('/cms/delivery/media/' + f.key, { credentials: 'include' });
        const b = await r.blob();
        const head = new TextDecoder().decode(await b.slice(0, 20).arrayBuffer()).toLowerCase();
        if (r.status !== 200 || b.size < 100 || head.includes('<html') || head.includes('<!doctype')) throw new Error('not a file');
        const ext = head.startsWith('%pdf-') ? '.pdf' : (EXT[(b.type || '').split(';')[0]] || '.pdf');
        save(b, `AXA§${f.rec}§${f.field}${ext}`);
      } catch (e) { S.failed.push(k); }
      S.done++;
      await sleep(1500);   // 慢慢下載，不要給系統太大負擔
    }
    const list = { company: 'AXA', at: new Date().toISOString(), downloaded: S.need.filter(k => !S.failed.includes(k)), rows: S.rows };
    save(new Blob([JSON.stringify(list)], { type: 'application/json' }), 'AXA§list.json');
    S.running = false; S.finished = true;
  })();
  return { started: true, files: S.need.length };
})()
