// Telegram 查表格機器人（Cloudflare Worker）
// 同事在群組打「@Habi_I_bot 友邦 理賠」，機器人回覆對應的表格連結。
// 資料直接讀網站上的 forms.json / services.json / variants.json，所以每天跟著網站一起更新，不用另外維護。
// 需要的設定：Cloudflare 上的密碼 TELEGRAM_BOT_TOKEN（由使用者自己輸入，不在程式碼裡）。

const SITE = "https://miyamori0525.github.io/insurance-forms/";
const MAX_ITEMS = 12;

// 公司別名（長的寫前面，避免「pru」先吃掉「prudential」）
const COMPANIES = [
  ["AIA", "友邦", ["友邦", "aia"]],
  ["CTF", "周大福", ["周大福人壽", "周大福", "ctf"]],
  ["MANULIFE", "宏利", ["manulife", "宏利"]],
  ["GENERALI", "忠意", ["generali", "忠意"]],
  ["AXA", "安盛", ["安盛", "axa"]],
  ["FWD", "富衛", ["富衛", "fwd"]],
  ["PRU", "保誠", ["prudential", "保誠", "pru"]],
  ["HSBC", "滙豐", ["滙豐", "匯豐", "hsbc"]],
];
// 服務別名 → 網站「依服務查找」的服務名稱
const SERVICES = [
  ["全額退保", ["全額退保", "取消保單", "退保"]],
  ["部分提領", ["部分提領", "部分退保", "提領", "提取", "提款", "攞錢"]],
  ["理賠", ["理賠", "索償", "索賠", "賠償", "claim"]],
  ["變更受益人", ["變更受益人", "更改受益人", "受益人"]],
  ["變更聯絡資料", ["變更聯絡資料", "聯絡資料", "地址", "電話", "電郵", "聯絡"]],
  ["保費繳付", ["保費繳付", "自動轉賬", "自動轉帳", "交保費", "繳費", "信用卡", "繳付"]],
  ["保單貸款", ["保單貸款", "貸款", "借錢"]],
  ["更改保單持有人", ["更改保單持有人", "保單持有人", "持有人", "轉名", "轉讓"]],
  ["保單復效", ["保單復效", "恢復保單", "復效"]],
];
// 以下三組與網站 index.html 一致
const SYN = {
  "轉數快": ["fps", "faster payment"], "退保": ["surrender", "cancel"], "受益人": ["beneficiar"],
  "理賠": ["claim"], "索償": ["claim"], "賠償": ["claim"], "貸款": ["loan"], "保單貸款": ["policy loan"],
  "地址": ["address", "contact", "personal particular", "personal detail"], "聯絡": ["contact"],
  "自動轉賬": ["autopay", "direct debit", "ebankin", "e-bankin"], "直接付款": ["direct debit"],
  "提取": ["withdrawal"], "轉讓": ["ownership", "assignment", "transfer"], "持有人": ["owner", "policyholder"],
  "稅務": ["tax", "self-cert", "crs", "fatca"], "身故": ["death"], "危疾": ["critical illness", "major illness"],
  "住院": ["hospital"], "意外": ["accident"], "門診": ["outpatient"], "醫療": ["medical"],
  "復效": ["reinstat"], "付款": ["payment"], "繳費": ["premium", "payment"], "保費": ["premium"],
  "更改": ["change", "amend", "alteration"], "補發": ["duplicate", "reprint", "replacement"],
  "簽名": ["signature"], "投資": ["investment", "fund", "switch"], "授權": ["authori"], "年金": ["annuity"],
};
const VAR = { "賬": "帳", "滙": "匯", "証": "證", "裏": "裡", "户": "戶", "綫": "線", "衞": "衛", "啓": "啟", "羣": "群", "麪": "麵", "峯": "峰", "着": "著", "爲": "為", "僞": "偽", "污": "汙", "竪": "豎", "缐": "線", "鈎": "鉤", "台": "臺" };
const CLAIM_SYN = { "住院": ["住院", "醫療"], "醫療": ["醫療", "住院"], "身故": ["身故", "死亡"], "死亡": ["死亡", "身故"],
  "癌症": ["癌"], "危疾": ["危疾", "嚴重疾病"], "嚴重疾病": ["嚴重疾病", "危疾"] };

const norm = s => String(s).toLowerCase().replace(/[賬滙証裏户綫衞啓羣麪峯着爲僞污竪缐鈎台]/g, c => VAR[c]);
const esc = s => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const termsFor = w => [w, ...Object.entries(SYN).filter(([k]) => norm(k).includes(w) || w.includes(norm(k))).flatMap(([, v]) => v)];
const coShort = code => (COMPANIES.find(c => c[0] === code) || [, code])[1];
const pageLink = (hash, label) => `👉 <a href="${SITE}#${hash.split("/").map(encodeURIComponent).join("/")}">${esc(label)}</a>`;

const HELP = [
  "📋 <b>查表格</b>",
  "在群組打 <code>@Habi_I_bot</code> 加上公司和服務，例如：",
  "• <code>@Habi_I_bot 友邦 理賠</code>",
  "• <code>@Habi_I_bot 宏利 退保</code>",
  "• <code>@Habi_I_bot 保誠 受益人</code>",
  "• <code>@Habi_I_bot 安盛 住院</code>（關鍵字搜尋）",
  "",
  "公司：友邦、周大福、宏利、忠意、安盛、富衛、保誠、滙豐",
  "服務：退保、提取、理賠、受益人、地址、繳費、貸款、轉名、復效",
  "",
  pageLink("svc", "打開表格網站"),
].join("\n");

// ---------- 查詢 ----------
function parse(text) {
  let t = norm(text);
  let co = null, svc = null;
  for (const [code, , aliases] of COMPANIES) {
    const a = aliases.find(x => t.includes(norm(x)));
    if (a) { co = code; t = t.replace(norm(a), " "); break; }
  }
  for (const [name, aliases] of SERVICES) {
    const a = aliases.find(x => t.includes(norm(x)));
    if (a) { svc = name; t = t.replace(norm(a), " "); break; }
  }
  const words = t.split(/[\s,，、。.?？!！:：;；()（）「」]+/).filter(w => w && !/^(的|表格|表|form|forms|要|點|點樣|如何|請問|請|有冇|有沒有|嗎|呢|啊|吖)$/.test(w));
  return { co, svc, words };
}

function line(f, showCo, note) {
  return `• ${showCo ? `[${esc(coShort(f.company))}] ` : ""}<a href="${esc(f.url)}">${esc(f.title)}</a>${note ? `（${esc(note)}）` : ""}${f.diff ? `\n　↳ ${esc(f.diff)}` : ""}`;
}

// 同名表格（與網站 index.html 的 mergeSame／varOf 一致）：
// 完全相同的檔案只留一份；名稱一樣但內容不同的，在 f.diff 寫明分別
function prepare(data, svcs, vars) {
  const used = new Set(Object.values(svcs.map).flatMap(m => Object.values(m)).flat().map(([id]) => id));
  const keep = {}, alias = {}, same = {};
  for (const f of data.forms) {
    if (!f.sha256) continue;
    const k = [f.company, f.title, f.category, f.sha256].join("｜"), o = keep[k];
    if (!o) { keep[k] = f; continue; }
    const [a, b] = used.has(f.id) && !used.has(o.id) ? [f, o] : [o, f];
    keep[k] = a; alias[b.id] = a.id;
    for (const x in alias) if (alias[x] === b.id) alias[x] = a.id;
  }
  const forms = data.forms.filter(f => !alias[f.id]).map(f => ({ ...f }));
  const map = {};
  for (const [co, m] of Object.entries(svcs.map)) {
    map[co] = {};
    for (const [name, items] of Object.entries(m)) {
      const seen = new Set();
      map[co][name] = items.map(([id, ...x]) => [alias[id] || id, ...x]).filter(([id]) => !seen.has(id) && seen.add(id));
    }
  }
  for (const f of forms) (same[f.company + "｜" + f.title] ??= []).push(f);
  for (const g of Object.values(same)) {
    if (g.length < 2) continue;
    for (const f of g) {
      const v = (vars.forms || {})[f.id];
      let name = f.filename || ""; try { name = decodeURIComponent(name); } catch (e) {}
      f.diff = v && (!v.sha || (f.sha256 || "").startsWith(v.sha)) ? v.note
        : g.filter(x => x.category === f.category).length === 1 ? `官網「${f.category}」分類` : "檔案：" + name;
    }
  }
  return { data: { ...data, forms }, svcs: { ...svcs, map } };
}
const hay = f => norm(f.title + " " + (f.diff || ""));

function claimForms(data, co, words) {
  const alt = x => CLAIM_SYN[x] || [x];
  const main = f => /申請|索償|賠償|索賠/.test(f.title) ? 0 : 1;   // 主要申請表排前面
  return data.forms.filter(f => f.company === co && f.category === "賠償")
    .filter(f => words.every(x => alt(x).some(y => hay(f).includes(norm(y)))))
    .map((f, i) => [f, i]).sort((a, b) => main(a[0]) - main(b[0]) || a[1] - b[1]).map(([f]) => f);
}

function answer(text, data, svcs) {
  const { co, svc, words } = parse(text);
  const byId = Object.fromEntries(data.forms.map(f => [f.id, f]));
  const out = [];
  const more = (n, hash, label) => { if (n > MAX_ITEMS) out.push(`…還有 ${n - MAX_ITEMS} 份`); out.push("", pageLink(hash, label)); };

  if (!co && !svc && !words.length) return HELP;

  // 公司 + 理賠：列出該公司「賠償」分類，可再用關鍵字縮小（例：友邦 理賠 住院）
  if (co && svc === "理賠") {
    const list = claimForms(data, co, words);
    if (!list.length) return `找不到${esc(coShort(co))}符合「${esc(words.join(" "))}」的理賠表格，換個關鍵字試試。\n\n${pageLink(`svc/${co}/理賠`, `${coShort(co)}・理賠（網站）`)}`;
    out.push(`📋 <b>${esc(coShort(co))}・理賠${words.length ? `（${esc(words.join(" "))}）` : ""}</b>　共 ${list.length} 份`);
    out.push(...list.slice(0, MAX_ITEMS).map(f => line(f)));
    more(list.length, `svc/${co}/理賠`, "在網站查看全部");
    return out.join("\n");
  }

  // 公司 + 服務
  if (co && svc) {
    const items = ((svcs.map[co] || {})[svc] || []).filter(([id]) => byId[id]);
    out.push(`📋 <b>${esc(coShort(co))}・${esc(svc)}</b>`);
    if (!items.length) out.push(esc(((svcs.notes || {})[co] || {})[svc] || "官網沒有提供這項服務的表格，請聯絡保險公司或經網上服務辦理。"));
    else out.push(...items.map(([id, st, note]) => line(byId[id], false, st === "check" ? (note || "請確認是否適用") : note)));
    out.push("", pageLink(`svc/${co}/${svc}`, "在網站查看"));
    return out.join("\n");
  }

  // 只有服務：每間公司列出來
  if (svc && !words.length) {
    out.push(`📋 <b>${esc(svc)}</b>（各公司）`);
    for (const [code] of COMPANIES) {
      if (svc === "理賠") {
        const n = data.forms.filter(f => f.company === code && f.category === "賠償").length;
        if (n) out.push(`• ${esc(coShort(code))}：<a href="${SITE}#svc/${code}/${encodeURIComponent(svc)}">${n} 份理賠表格</a>`);
        continue;
      }
      const items = ((svcs.map[code] || {})[svc] || []).filter(([id]) => byId[id]);
      if (items.length) out.push(...items.slice(0, 3).map(([id, st, note]) => line(byId[id], true, st === "check" ? (note || "請確認是否適用") : note)));
    }
    out.push("", "💡 加上公司名稱會更準確，例如：<code>@Habi_I_bot 友邦 " + esc(svc) + "</code>");
    return out.join("\n");
  }

  // 只有公司
  if (co && !words.length) {
    return [`📋 <b>${esc(coShort(co))}</b>：想找哪一項服務？例如 <code>@Habi_I_bot ${esc(coShort(co))} 理賠</code>`, "",
      "服務：退保、提取、理賠、受益人、地址、繳費、貸款、轉名、復效", "",
      pageLink(`svc/${co}`, `${coShort(co)}・依服務查找`)].join("\n");
  }

  // 關鍵字搜尋（服務名稱也當作關鍵字一起找）
  const kw = svc ? [...words, ...SERVICES.find(s => s[0] === svc)[1].slice(-1)] : words;
  const list = data.forms.filter(f => !co || f.company === co)
    .filter(f => kw.every(w => termsFor(norm(w)).some(t => hay(f).includes(norm(t)))));
  const label = `${co ? coShort(co) + " " : ""}${kw.join(" ")}`;
  if (!list.length) return `找不到符合「${esc(label)}」的表格，換個關鍵字試試。\n\n${HELP}`;
  out.push(`🔎 <b>${esc(label)}</b>　共 ${list.length} 份`);
  out.push(...list.slice(0, MAX_ITEMS).map(f => line(f, !co)));
  const coName = co && (data.forms.find(f => f.company === co) || {}).company_name;
  more(list.length, coName ? `all/${coName}` : "all", "在網站查看全部表格");
  return out.join("\n");
}

// ---------- 資料（快取 10 分鐘） ----------
let cache = { at: 0 };
async function loadData() {
  if (Date.now() - cache.at < 600000) return cache;
  const get = p => fetch(SITE + p, { cf: { cacheTtl: 600, cacheEverything: true } }).then(r => { if (!r.ok) throw new Error(p + " " + r.status); return r.json(); });
  const [data, svcs, vars] = await Promise.all([get("forms.json"), get("services.json"),
    get("variants.json").catch(() => ({}))]);   // 說明檔讀不到時照常回覆，只是改用分類或檔案名稱
  cache = { at: Date.now(), ...prepare(data, svcs, vars) };
  return cache;
}

// ---------- Telegram ----------
async function hookSecret(token) {
  const h = await crypto.subtle.digest("SHA-256", new TextEncoder().encode("hook:" + token));
  return [...new Uint8Array(h)].slice(0, 16).map(b => b.toString(16).padStart(2, "0")).join("");
}
const tg = (env, method, body) => fetch(`https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/${method}`, {
  method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }).then(r => r.json());

async function onMessage(env, msg) {
  const raw = msg.text || "";
  if (!raw) return;
  const me = (env.BOT_USERNAME || "Habi_I_bot").toLowerCase();
  const private_ = msg.chat.type === "private";
  const lower = raw.toLowerCase();
  const cmd = lower.match(/^\/([a-z_]+)(@[a-z0-9_]+)?/);
  if (cmd && cmd[2] && cmd[2] !== "@" + me) return;          // 給別的機器人的指令
  const mentioned = lower.includes("@" + me);
  const replyToMe = msg.reply_to_message && msg.reply_to_message.from && (msg.reply_to_message.from.username || "").toLowerCase() === me;
  if (!private_ && !cmd && !mentioned && !replyToMe) return;

  let text, query = raw.replace(new RegExp("@" + me, "ig"), " ").trim();
  if (cmd) {
    query = query.replace(/^\/[a-z_]+/i, "").trim();
    if (cmd[1] === "chatid") text = `這個聊天室的代號：<code>${msg.chat.id}</code>`;
    else if (cmd[1] === "start" || cmd[1] === "help") text = HELP;
  }
  if (!text) {
    try {
      const { data, svcs } = await loadData();
      text = answer(query, data, svcs);
    } catch (e) {
      text = "暫時讀取不到表格資料，請稍後再試，或直接打開網站。\n\n" + pageLink("svc", "表格網站");
    }
  }
  await tg(env, "sendMessage", { chat_id: msg.chat.id, text, parse_mode: "HTML",
    link_preview_options: { is_disabled: true },
    reply_parameters: { message_id: msg.message_id, allow_sending_without_reply: true } });
}

export default {
  async fetch(req, env, ctx) {
    const url = new URL(req.url);
    if (!env.TELEGRAM_BOT_TOKEN) return new Response("尚未設定 TELEGRAM_BOT_TOKEN", { status: 500 });
    const secret = await hookSecret(env.TELEGRAM_BOT_TOKEN);

    // 開一次 /setup：把 Telegram 的訊息導到這個 Worker（重複開也沒關係）
    if (url.pathname === "/setup") {
      const r = await tg(env, "setWebhook", { url: `${url.origin}/hook`, secret_token: secret,
        allowed_updates: ["message"], drop_pending_updates: true });
      await tg(env, "setMyCommands", { commands: [
        { command: "form", description: "查表格，例如 /form 友邦 理賠" },
        { command: "help", description: "使用說明" },
        { command: "chatid", description: "顯示這個聊天室的代號" } ] });
      return new Response(r.ok ? "✅ 設定完成，可以在 Telegram 試用了" : "❌ 設定失敗：" + r.description,
        { headers: { "content-type": "text/plain; charset=utf-8" } });
    }

    if (url.pathname === "/hook" && req.method === "POST") {
      if (req.headers.get("X-Telegram-Bot-Api-Secret-Token") !== secret) return new Response("forbidden", { status: 403 });
      const upd = await req.json().catch(() => ({}));
      if (upd.message) ctx.waitUntil(onMessage(env, upd.message).catch(e => console.log("error", e)));
      return new Response("ok");
    }
    return new Response("查表格機器人運作中", { headers: { "content-type": "text/plain; charset=utf-8" } });
  },
};

export { answer, parse, prepare };   // 給本機測試用
