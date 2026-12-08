"""把「內部文件」資料夾裡的檔案用共用密碼加密，輸出到 docs/internal/。

GitHub 上只會有加密後的亂碼；同事在網站輸入密碼後，才在自己的瀏覽器裡解密。
原始檔案永遠不會放進 GitHub。

資料夾結構（放在 repo 外面，避免不小心上載原檔）：
    內部文件/<公司代號>/<類別>/<檔名>.pdf
    例如：內部文件/AIA/投保/投保申請書.pdf
公司代號：AIA CTF PRU MANULIFE GENERALI HSBC FWD FWDB AXA（FWD = 前大都會帳號的文件，FWDB = 富衛本身）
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
COMPANIES = ["AIA", "CTF", "PRU", "MANULIFE", "GENERALI", "HSBC", "FWD", "FWDB", "AXA"]   # FWD = 富衛（大都會）, FWDB = 富衛本身（百慕達）
TYPES = {".pdf": "application/pdf", ".doc": "application/msword",
         ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
         ".xls": "application/vnd.ms-excel",
         ".xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
         ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".png": "image/png"}
CHECK = b"insurance-forms-internal-v1"


import re

ZH_TITLES = SRC / ".zh_titles.json"     # 只有英文名稱的表格 → 中文譯名（放在 repo 外，跟文件一樣不公開）
CJK = re.compile(r"[一-鿿]")


def split_title(title: str, co: str, zh_map: dict):
    """回傳 (中文主標題, 英文副標題, 是否譯名)。官方中英對照的名稱拆開；只有英文的用譯名。"""
    if not CJK.search(title):
        zh = zh_map.get(f"{co}|{title}")
        return (zh, title, True) if zh else (title, "", False)
    first = CJK.search(title).start()
    if re.match(r"[A-Za-z0-9]", title):
        cut = first
        while cut > 0 and title[cut - 1] in "「『（(【[“\"":
            cut -= 1
        en, zh = title[:cut].strip(" -–—_／/"), title[cut:].strip()
        if len(re.findall(r"[A-Za-z]{2,}", en)) >= 2 and zh:
            return zh, en, False
        return title, "", False
    m = re.search(r"\s[-–—]\s([^一-鿿]*[A-Za-z]{2,}[^一-鿿]*)$", title)
    if m:
        return title[:m.start()].strip(), m.group(1).strip(), False
    return title, "", False


# 依服務篩選：按名稱及類別判斷（一份文件可屬多個服務）
SERVICES = [
    ("理賠", r"claim|索償|理賠|索賠|賠償|medical certificate|醫療證明|physician|醫生"),
    ("退保／提取", r"surrender|terminat|withdraw|cancel|退保|終止|提取|提領|取消|退還"),
    ("變更受益人", r"beneficiar|受益人"),
    ("更改保單持有人", r"ownership|policy ?owner|policyholder|owner arrangement|保單持有人|轉讓|assignment"),
    ("變更聯絡資料", r"contact|address|personal (details|particulars)|聯絡|地址|個人資料更改|particulars"),
    ("保費繳付", r"premium payment|payment method|direct debit|autopay|bank|credit card|payment|payor|cheque|deposit|繳費|繳付|付款|轉賬|轉帳|保費預存|保費儲存|存款|支票|徵費"),
    ("保單貸款", r"loan|貸款"),
    ("保單復效", r"reinstat|復效"),
    ("稅務聲明", r"\bcrs\b|fatca|tax|稅務|common reporting|self-certif|自我證明"),
    ("健康／核保問卷", r"questionnaire|問卷|health declaration|健康聲明|health certificate|健康證明"),
]
NB = r"新生意|新造業務|新業務|核保|投保|application form|申請書|投保書|\bnb\b|proposal"


def services_of(text: str, cat: str):
    out = [name for name, pat in SERVICES if re.search(pat, text, re.I)]   # 只看文件名稱
    if re.search(r"問卷|questionnaire", cat, re.I) and "健康／核保問卷" not in out:
        out.append("健康／核保問卷")
    if re.search(NB, cat, re.I) or re.search(r"投保|application for(m)? .*insurance|insurance application|申請表樣本", text, re.I):
        if not any(s in out for s in ("理賠",)):
            out.insert(0, "投保")
    if re.search(r"索償|理賠|索賠|claim", cat, re.I) and "理賠" not in out:
        out.insert(0, "理賠")
    if not out:
        out = ["保單服務（其他）"] if re.search(r"保單服務|policy service|pos", cat, re.I) else ["其他"]
    return out


# 壓縮 PDF（GitHub Pages 網站上限 1 GB）：文字不變，掃描圖片降到 150 dpi；原檔不改，
# 壓縮結果按原檔內容存在 內部文件/.壓縮暫存/，原檔沒變就沿用，不會重新上載。
SHRINK_DIR = SRC / ".壓縮暫存"


def shrink(data: bytes) -> bytes:
    key = hashlib.sha256(data).hexdigest()
    cached = SHRINK_DIR / f"{key}.pdf"
    if cached.exists():
        out = cached.read_bytes()
        return out or data          # 空檔 = 壓縮不划算，用原檔
    out = b""
    try:
        import warnings, pymupdf
        warnings.filterwarnings("ignore")
        pymupdf.TOOLS.mupdf_display_errors(False)

        def looks(b):     # 每頁縮細成小圖，用來比對壓縮前後畫面是否一樣
            d = pymupdf.open(stream=b, filetype="pdf")
            return [pg.get_pixmap(dpi=18).samples for pg in d]

        def same(a, b):
            return len(a) == len(b) and all(
                len(x) == len(y) and sum(abs(p - q) for p, q in zip(x, y)) / max(len(x), 1) < 6 for x, y in zip(a, b))

        ref = looks(data)
        for lossy in (True, False):     # 先試「圖片降到 150 dpi」，畫面有變就改用只整理結構（不改內容）
            d = pymupdf.open(stream=data, filetype="pdf")
            if lossy:
                d.rewrite_images(dpi_threshold=160, dpi_target=150, quality=75)
            small = d.tobytes(garbage=4, deflate=True, deflate_images=True, deflate_fonts=True, use_objstms=1)
            if len(small) < len(data) * 0.95 and same(ref, looks(small)):
                out = small
                break
    except Exception:
        out = b""
    SHRINK_DIR.mkdir(exist_ok=True)
    cached.write_bytes(out)
    return out or data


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
        rel = p.relative_to(SRC).parts
        if not p.is_file() or any(x.startswith(".") for x in rel) or p.name.startswith("~$"):
            continue
        ext = p.suffix.lower()
        if len(rel) < 2 or rel[0] not in COMPANIES or ext not in TYPES:
            skipped.append(str(p.relative_to(SRC)))
            continue
        files.append((rel[0], rel[1] if len(rel) > 2 else "其他", p))

    (OUT / "f").mkdir(parents=True, exist_ok=True)
    zh_map = json.loads(ZH_TITLES.read_text("utf-8")) if ZH_TITLES.exists() else {}
    index, keep, untranslated = [], set(), []
    todo = sum(1 for _, _, p in files if p.suffix.lower() == ".pdf")
    if todo:
        print(f"正在處理 {len(files)} 份文件（第一次會壓縮 PDF，需要幾分鐘）…")
    for n, (co, cat, p) in enumerate(files, 1):
        data = p.read_bytes()
        if p.suffix.lower() == ".pdf":
            data = shrink(data)
        if n % 100 == 0:
            print(f"  {n} / {len(files)}")
        fid = hmac.new(key, b"id" + data, hashlib.sha256).hexdigest()[:20]
        target = OUT / "f" / f"{fid}.bin"
        if not target.exists():
            target.write_bytes(seal(key, data))
        keep.add(target.name)
        zh, en, tr = split_title(p.stem, co, zh_map)
        if not CJK.search(zh):
            untranslated.append(f"{co}|{p.stem}")
        index.append({"id": fid, "co": co, "cat": cat, "title": p.stem, "zh": zh, "en": en, "tr": tr,
                      "svc": services_of(p.stem + " " + zh, cat), "ext": p.suffix.lower(),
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
    if untranslated:
        print(f"\n有 {len(untranslated)} 份新表格只有英文名稱，網站暫時顯示英文。請叫 Claude 補上中文譯名：")
        for u in untranslated[:20]:
            print("  " + u)


if __name__ == "__main__":
    main()
