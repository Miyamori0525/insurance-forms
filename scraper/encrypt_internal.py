"""把「內部文件」資料夾裡的檔案用共用密碼加密，輸出到 docs/internal/。

GitHub 上只會有加密後的亂碼；同事在網站輸入密碼後，才在自己的瀏覽器裡解密。
原始檔案永遠不會放進 GitHub。

資料夾結構（放在 repo 外面，避免不小心上載原檔）：
    內部文件/<公司代號>/<類別>/<檔名>.pdf
    例如：內部文件/AIA/投保/投保申請書.pdf
公司代號：AIA CTF PRU MANULIFE GENERALI HSBC FWD AXA
檔名（不含副檔名）就是網站上顯示的名稱；檔案修改日期當作「下載日期」。

用法：
    python scraper/encrypt_internal.py                  # 用現有密碼更新
    python scraper/encrypt_internal.py --new-password   # 第一次設定，或更換密碼
密碼只會在畫面上輸入，不會儲存在任何檔案。

加密方式：PBKDF2-SHA256（600,000 次）由密碼產生金鑰，AES-256-GCM 加密。
同一份檔案每次加密結果一樣，所以沒改過的檔案不會重複上載。
"""
import argparse, base64, getpass, hashlib, hmac, json, os, sys, time
from pathlib import Path
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from cryptography.exceptions import InvalidTag

ROOT = Path(__file__).resolve().parent.parent
SRC = ROOT.parent / "內部文件"
OUT = ROOT / "docs" / "internal"
META = OUT / "meta.json"
ITER = 600_000
COMPANIES = ["AIA", "CTF", "PRU", "MANULIFE", "GENERALI", "HSBC", "FWD", "AXA"]
TYPES = {".pdf": "application/pdf", ".doc": "application/msword",
         ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
         ".xls": "application/vnd.ms-excel",
         ".xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
         ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".png": "image/png"}
CHECK = b"insurance-forms-internal-v1"


def derive(pw: str, salt: bytes) -> bytes:
    return hashlib.pbkdf2_hmac("sha256", pw.encode("utf-8"), salt, ITER, 32)


def seal(key: bytes, data: bytes) -> bytes:
    # 由內容決定 nonce：同內容同結果（不會重複上載），不同內容一定不同 nonce
    nonce = hmac.new(key, b"nonce" + data, hashlib.sha256).digest()[:12]
    return nonce + AESGCM(key).encrypt(nonce, data, None)


def opened(key: bytes, blob: bytes) -> bytes:
    return AESGCM(key).decrypt(blob[:12], blob[12:], None)


def ask_password(new: bool) -> str:
    pw = getpass.getpass("請輸入共用密碼（輸入時畫面不會顯示）：")
    if new:
        if len(pw) < 10:
            sys.exit("密碼太短，請用最少 10 個字元。")
        if getpass.getpass("請再輸入一次確認：") != pw:
            sys.exit("兩次輸入的密碼不一樣，請重新執行。")
    return pw


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--new-password", action="store_true", help="第一次設定或更換密碼")
    args = ap.parse_args()

    if not SRC.is_dir():
        SRC.mkdir(parents=True)
        for c in COMPANIES:
            (SRC / c).mkdir(exist_ok=True)
        print(f"已建立資料夾：{SRC}\n請把文件放進 <公司>/<類別>/ 後再執行一次。")
        return

    new = args.new_password or not META.exists()
    if new:
        print("設定新的共用密碼。" + ("（會取代舊密碼，所有同事要用新密碼登入）" if META.exists() else ""))
        pw = ask_password(True)
        salt = os.urandom(16)
        key = derive(pw, salt)
    else:
        meta = json.loads(META.read_text("utf-8"))
        salt = base64.b64decode(meta["salt"])
        key = derive(ask_password(False), salt)
        try:
            opened(key, base64.b64decode(meta["check"]))
        except InvalidTag:
            sys.exit("密碼不正確。如要更換密碼，請用「更換密碼」。")

    files, skipped = [], []
    for p in sorted(SRC.rglob("*")):
        if not p.is_file() or p.name.startswith((".", "~$")):
            continue
        rel = p.relative_to(SRC).parts
        ext = p.suffix.lower()
        if len(rel) < 2 or rel[0] not in COMPANIES or ext not in TYPES:
            skipped.append(str(p.relative_to(SRC)))
            continue
        files.append((rel[0], rel[1] if len(rel) > 2 else "其他", p))

    (OUT / "f").mkdir(parents=True, exist_ok=True)
    index, keep = [], set()
    for co, cat, p in files:
        data = p.read_bytes()
        fid = hmac.new(key, b"id" + data, hashlib.sha256).hexdigest()[:20]
        target = OUT / "f" / f"{fid}.bin"
        if not target.exists():
            target.write_bytes(seal(key, data))
        keep.add(target.name)
        index.append({"id": fid, "co": co, "cat": cat, "title": p.stem, "ext": p.suffix.lower(),
                      "type": TYPES[p.suffix.lower()], "size": len(data),
                      "date": time.strftime("%Y-%m-%d", time.localtime(p.stat().st_mtime))})

    removed = 0
    for old in (OUT / "f").glob("*.bin"):
        if old.name not in keep:
            old.unlink(); removed += 1

    idx = json.dumps({"updated": time.strftime("%Y-%m-%d"), "files": index}, ensure_ascii=False).encode("utf-8")
    (OUT / "index.bin").write_bytes(seal(key, idx))
    META.write_text(json.dumps({"v": 1, "iter": ITER, "salt": base64.b64encode(salt).decode(),
                                "check": base64.b64encode(seal(key, CHECK)).decode()}, indent=1), "utf-8")

    print(f"完成：{len(index)} 份文件已加密，移除舊檔 {removed} 份。")
    for s in skipped:
        print(f"  略過（位置或檔案類型不對）：{s}")


if __name__ == "__main__":
    main()
