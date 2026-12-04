// 周大福 B.O.S.S.：在 ctf_list.js 之後執行（同一個已登入的分頁）。
// 在背景逐個下載需要更新的文件到 Chrome 的「下載」資料夾，檔名為 CTF§<rec>§<field>.<副檔名>，
// 最後再下載 CTF§list.json（全部文件清單），供 internal_tools.py update 整理。
// 立即返回；之後用 window.__ctf 查看進度（done / need.length / failed / finished）。
(() => {
  const S = window.__ctf;
  if (!S) return { error: '請先執行 ctf_list.js' };
  if (S.running) return { error: '已在下載中', done: S.done, of: S.need.length };
  S.running = true; S.finished = false;
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const save = (blob, name) => {
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name;
    document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 60000);
  };
  const byKey = {};
  for (const r of S.rows) for (const f of r.files) byKey[f.rec + '|' + f.field] = f;
  (async () => {
    const cf = window.frames['content'];
    for (const k of S.need) {
      const f = byKey[k];
      try {
        const token = typeof cf.getTokenAsParam === 'function' ? cf.getTokenAsParam() : '';
        const url = `/sss/downloadList.do?reqCode=browPicture&rec_id=${encodeURIComponent(f.rec)}&fieldName=${encodeURIComponent(f.field)}&fieldCont=${encodeURIComponent(f.data)}&openType=N${token}`;
        const r = await fetch(url, { credentials: 'include' });
        const b = await r.blob();
        const head = new TextDecoder().decode(await b.slice(0, 20).arrayBuffer()).toLowerCase();
        if (r.status !== 200 || b.size < 100 || head.includes('<html') || head.includes('<!doctype')) throw new Error('not a file');
        const disp = decodeURIComponent((r.headers.get('content-disposition') || '').replace(/.*filename\*?=(?:UTF-8'')?"?([^";]+).*/i, '$1'));
        const ext = (disp.match(/\.[A-Za-z0-9]{2,5}$/) || ['.pdf'])[0].toLowerCase();
        f.file = disp;
        save(b, `CTF§${f.rec}§${f.field}${ext}`);
      } catch (e) { S.failed.push(k); }
      S.done++;
      await sleep(1500);   // 慢慢下載，不要給系統太大負擔
    }
    const list = { company: 'CTF', at: new Date().toISOString(), downloaded: S.need.filter(k => !S.failed.includes(k)), rows: S.rows };
    save(new Blob([JSON.stringify(list)], { type: 'application/json' }), 'CTF§list.json');
    S.running = false; S.finished = true;
  })();
  return { started: true, files: S.need.length };
})()
