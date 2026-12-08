// 內部文件加密檔的下載點：GET /f/<文件編號>.bin → 從 R2 讀出來。
// 檔案本身已用團隊密碼加密（AES-GCM），這裡只是搬運亂碼；沒有密碼打開也看不到內容。
// 檔名 = 內容指紋，內容一變檔名就變，所以可以讓瀏覽器長期快取。
const CORS = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Methods": "GET, HEAD, OPTIONS" };

export default {
  async fetch(req, env) {
    if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });
    if (req.method !== "GET" && req.method !== "HEAD") return new Response("Method not allowed", { status: 405, headers: CORS });
    const m = new URL(req.url).pathname.match(/^\/(f\/[0-9a-f]{20}\.bin)$/);
    if (!m) return new Response("Not found", { status: 404, headers: CORS });
    const obj = await env.FILES.get(m[1]);
    if (!obj) return new Response("Not found", { status: 404, headers: CORS });
    return new Response(req.method === "HEAD" ? null : obj.body, {
      headers: { ...CORS, "Content-Type": "application/octet-stream", "Content-Length": String(obj.size),
                 "ETag": obj.httpEtag, "Cache-Control": "public, max-age=31536000, immutable" },
    });
  },
};
