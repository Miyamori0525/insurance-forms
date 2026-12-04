// AXA 安盛 AXA360 — New E-Library：在 axa_lib_list.js 完成（window.__axalib.phase === 'done'）之後執行，同一個分頁。
// 用頁面本身「下載」按鈕所開的同一條連結（/contenthub/download/<Id>），在背景逐個下載到 Chrome 的「下載」資料夾，
// 檔名為 AXA§<rec>§pdf.<副檔名>；最後下載 AXA§list-lib.json（part: "lib"，只管 lib_ 開頭的記錄）。
// 立即返回；之後用 window.__axalib 查看進度（done / need.length / failed / finished）。
(() => {
  const S = window.__axalib;
  if (!S || S.phase !== 'done') return { error: '請先執行 axa_lib_list.js 並等它完成' };
  if (S.running) return { error: '已在下載中', done: S.done, of: S.need.length };
  S.running = true; S.finished = false; S.done = 0; S.failed = [];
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
        const r = await fetch('/contenthub/download/' + f.id + '?operationContext=S1', { credentials: 'include' });
        const b = await r.blob();
        const head = new TextDecoder().decode(await b.slice(0, 20).arrayBuffer()).toLowerCase();
        if (r.status !== 200 || b.size < 100 || head.includes('<html') || head.includes('<!doctype')) throw new Error('not a file');
        const ext = head.startsWith('%pdf-') ? '.pdf' : head.startsWith('pk') ? ((b.type || '').includes('sheet') ? '.xlsx' : '.docx')
                  : (EXT[(b.type || '').split(';')[0]] || '.pdf');
        save(b, `AXA§${f.rec}§${f.field}${ext}`);
      } catch (e) { S.failed.push(k); }
      S.done++;
      await sleep(1500);   // 慢慢下載，不要給系統太大負擔
    }
    const rows = S.rows.map(r => ({ ...r, files: r.files.map(({ id, ...f }) => f) }));   // Id 每次登入不同，不用存
    const list = { company: 'AXA', part: 'lib', at: new Date().toISOString(), downloaded: S.need.filter(k => !S.failed.includes(k)), rows };
    save(new Blob([JSON.stringify(list)], { type: 'application/json' }), 'AXA§list-lib.json');
    S.running = false; S.finished = true;
  })();
  return { started: true, files: S.need.length };
})()
