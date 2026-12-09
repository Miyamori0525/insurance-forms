"""發送一則自訂訊息到 Telegram 群組（例如每週內部文件更新清單）。

由 GitHub Actions 的「發送群組通知」工作流程執行。訊息文字放在加密設定 NOTIFY_TEXT，
不寫在程式碼或執行記錄裡（儲存庫是公開的，內部文件名稱不能外洩）。
這個程式不會印出訊息內容。訊息用 Telegram 的 HTML 格式（<b>、<a>；& 要寫成 &amp;）。
"""
import json
import os
import sys
import urllib.error
import urllib.request


def main():
    token = os.environ.get("TELEGRAM_BOT_TOKEN")
    chat = os.environ.get("TELEGRAM_CHAT_ID")
    text = (os.environ.get("NOTIFY_TEXT") or "").strip()
    if not token or not chat:
        sys.exit("尚未設定 TELEGRAM_BOT_TOKEN 或 TELEGRAM_CHAT_ID")
    if not text:
        sys.exit("NOTIFY_TEXT 是空的，沒有東西可發")
    # Telegram 每則訊息上限 4096 字：太長就按行分成幾則
    chunks, cur = [], ""
    for line in text.split("\n"):
        if cur and len(cur) + len(line) > 3800:
            chunks.append(cur)
            cur = ""
        cur += line + "\n"
    chunks.append(cur)
    failed = 0
    for c in chunks:
        req = urllib.request.Request(
            f"https://api.telegram.org/bot{token}/sendMessage",
            data=json.dumps({"chat_id": chat, "text": c, "parse_mode": "HTML",
                             "disable_web_page_preview": True}).encode(),
            headers={"Content-Type": "application/json"})
        try:
            with urllib.request.urlopen(req, timeout=30) as r:
                ok = json.load(r).get("ok")
        except urllib.error.HTTPError as e:
            ok = False
            try:
                print("Telegram 傳送失敗：", e.code, json.load(e).get("description"))
            except Exception:
                print("Telegram 傳送失敗：", e.code)
        if not ok:
            failed += 1
    print(f"已發送 {len(chunks) - failed} / {len(chunks)} 則")
    if failed:
        sys.exit(1)


if __name__ == "__main__":
    main()
