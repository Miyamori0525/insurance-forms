"""把 Claude 在 Chrome 下載的後台文件，由「下載」資料夾整理到 內部文件/<公司>/<類別>/<中文名稱>.pdf

下載的檔名格式：CTF§<rec>§<field>.pdf，另有一個 CTF§list.json（全部文件清單）。
這裡會：搬檔案、按官方中文名稱改名、刪走已下架的文件、更新 內部文件/.ctf_manifest.json。
帳號密碼完全不經這裡；登入由用戶自己在 Chrome 完成。
"""
import json, os, re, time
from pathlib import Path

DOWNLOADS = Path.home() / "Downloads"
SRC = Path(__file__).resolve().parents[2] / "內部文件"


def safe_name(s: str) -> str:
    s = s.replace("/", "／").replace("\\", "／").replace(":", "：").replace("?", "？").replace("*", "＊")
    s = re.sub(r'["<>|\r\n\t]+', " ", s)
    s = re.sub(r"\s+", " ", s).strip().rstrip(".")
    return s[:100] or "未命名"


def plan_paths(rows):
    """每份文件的儲存位置：<類別>/<中文名稱>；同名時加上英文檔名分辨。"""
    groups = {}
    for r in rows:
        for i, fl in enumerate(r["files"]):
            base = r["title"] + (f"（{i + 1}）" if len(r["files"]) > 1 else "")
            groups.setdefault((safe_name(r["cat"]), safe_name(base)), []).append(fl)
    paths = {}
    for (cat, base), items in groups.items():
        names = []
        for fl in items:
            label = re.sub(r"\.(pdf|docx?|xlsx?|jpe?g|png)$", "", fl.get("label", ""), flags=re.I)
            names.append(base if len(items) == 1 else f"{base} - {safe_name(label)}")
        if len(set(names)) < len(names):
            # 連英文檔名都一樣（例如同名的不同記錄）：按記錄編號排序後加（1）（2）……
            order = sorted(range(len(items)), key=lambda i: str(items[i]["rec"]))
            names = [None] * len(items)
            for n, i in enumerate(order):
                names[i] = f"{base}（{n + 1}）"
        for fl, name in zip(items, names):
            paths[f"{fl['rec']}|{fl['field']}"] = f"{cat}/{name}"
    return paths


def _newest(pattern):
    found = sorted(DOWNLOADS.glob(pattern), key=lambda p: p.stat().st_mtime, reverse=True)
    return found


def _owned(rec, part):
    """一間公司可以有幾份清單（例如 AXA 的表格頁 + E-Library，part = "lib"）。
    每份清單只管自己的記錄（rec 以 "<part>_" 開頭），不會刪走另一份清單的文件。"""
    if part:
        return rec.startswith(part + "_")
    return not any(rec.startswith(p + "_") for p in PARTS)


PARTS = ("lib",)   # 已知的額外清單


def import_company(co="CTF", log=print):
    """回傳 (新增, 更新, 下架) 數目；找不到清單就回傳 None。"""
    newest = {}
    for p in _newest(f"{co}§list*.json"):
        part = json.loads(p.read_text("utf-8")).get("part", "")
        newest.setdefault(part, p)
    if not newest:
        return None
    total = [0, 0, 0]
    for part, p in newest.items():
        res = _import_list(co, json.loads(p.read_text("utf-8")), part, log)
        total = [a + b for a, b in zip(total, res)]
    for p in _newest(f"{co}§*"):     # 清走下載資料夾裡的暫存檔
        try: p.unlink()
        except OSError: pass
    return tuple(total)


def _import_list(co, data, part, log):
    dest = SRC / co
    man_path = SRC / f".{co.lower()}_manifest.json"
    full = json.loads(man_path.read_text("utf-8")) if man_path.exists() else {}
    manifest = {k: v for k, v in full.items() if _owned(k, part)}
    others = {k: v for k, v in full.items() if not _owned(k, part)}
    paths = plan_paths(data["rows"])
    dates = {f"{f['rec']}|{f['field']}": r["date"] for r in data["rows"] for f in r["files"]}
    hashes = {f"{f['rec']}|{f['field']}": f["hash"] for r in data["rows"] for f in r["files"] if f.get("hash")}
    got = set(data.get("downloaded", []))
    new_man, added, updated, removed, missing = {}, 0, 0, 0, []

    for k, rel in paths.items():
        rec, field = k.split("|")
        old = manifest.get(k)
        if k in got:
            # 「FILE_NAME.pdf」或 Chrome 重複時的「FILE_NAME (1).pdf」，不要誤配 FILE_NAME2
            files = _newest(f"{co}§{rec}§{field}.*") + _newest(f"{co}§{rec}§{field} (*")
            if not files:
                missing.append(rel);
                if old: new_man[k] = old
                continue
            src = files[0]
            ext = src.suffix.lower() if src.suffix.lower() != ".json" else ".pdf"
            target = dest / (rel + ext)
            target.parent.mkdir(parents=True, exist_ok=True)
            if old and (dest / old["path"]).exists() and old["path"] != rel + ext:
                (dest / old["path"]).unlink()
            os.replace(src, target)
            d, m, y = dates[k].split("/")
            ts = time.mktime((int(y), int(m), int(d), 12, 0, 0, 0, 0, -1))
            os.utime(target, (ts, ts))     # 網站上顯示的日期 = 保險公司的發佈日期
            new_man[k] = {"date": dates[k], "path": rel + ext}
            if k in hashes:
                new_man[k]["hash"] = hashes[k]     # 沒有發佈日期的公司（忠意）用內容指紋判斷更新
            if old: updated += 1
            else: added += 1
        elif old:
            # 沒有改動；如名稱規則令路徑改變，順便改名
            p_old = dest / old["path"]
            want = rel + Path(old["path"]).suffix
            if p_old.exists() and old["path"] != want:
                (dest / want).parent.mkdir(parents=True, exist_ok=True)
                os.replace(p_old, dest / want)
                old = {**old, "path": want}
            new_man[k] = old

    in_use = {v["path"] for v in new_man.values()}     # 新版換了記錄編號但名稱一樣：不要把剛放好的新檔當舊檔刪走
    for k, old in manifest.items():
        if k not in paths:
            p = dest / old["path"]
            if old["path"] not in in_use and p.exists():
                p.unlink()
            removed += 1

    for d in sorted((p for p in dest.rglob("*") if p.is_dir()), reverse=True):
        if not any(d.iterdir()):
            d.rmdir()
    man_path.write_text(json.dumps({**others, **new_man}, ensure_ascii=False, indent=1), "utf-8")

    log(f"{co}{'（' + part + '）' if part else ''}：新增 {added} 份、更新 {updated} 份、下架 {removed} 份")
    for m in missing:
        log(f"  ⚠ 找不到下載檔（下次再試）：{m}")
    return added, updated, removed


def manifest_dates(co="CTF"):
    """給 Claude 放進 <公司>_list.js 的比對資料：{"rec|field": "發佈日期"}；有內容指紋的（忠意）就給指紋"""
    p = SRC / f".{co.lower()}_manifest.json"
    if not p.exists():
        return {}
    return {k: v.get("hash") or v["date"] for k, v in json.loads(p.read_text("utf-8")).items()}


if __name__ == "__main__":
    import sys
    if len(sys.argv) > 1 and sys.argv[1] == "manifest":
        print(json.dumps(manifest_dates(sys.argv[2] if len(sys.argv) > 2 else "CTF"), ensure_ascii=False))
    else:
        import_company()
