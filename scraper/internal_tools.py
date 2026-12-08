"""內部文件工具：由上層資料夾的 .bat 呼叫（.bat 只放英文，避免 Windows 命令列讀錯中文）。

    python scraper/internal_tools.py update     整理 Claude 下載的後台文件 → 加密 → 上載
    python scraper/internal_tools.py password   更換內部文件密碼

流程：你在 Chrome 自己登入保險公司後台 → Claude 在已登入的分頁讀取下載區、把有更新的文件
下載到「下載」資料夾 → 你雙擊「更新內部文件.bat」完成整理、加密和上載。
"""
import subprocess, sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
REPO = HERE.parent
GIT = r"C:\Program Files\Git\cmd\git.exe"
sys.path.insert(0, str(HERE))


def git(*args):
    r = subprocess.run([GIT, *args], cwd=REPO, capture_output=True, text=True, encoding="utf-8", errors="replace")
    if r.returncode:
        raise RuntimeError(f"git {' '.join(args)} 失敗：{(r.stderr or r.stdout).strip()[:500]}")
    return r.stdout


# ── R2：加密檔（docs/internal/f/*.bin）放在 Cloudflare R2，GitHub 只放清單（index.bin / meta.json）──
NODE = r"C:\Program Files\nodejs\node.exe"
FILES_DIR = REPO / "files"                       # wrangler.toml（Worker habi-forms-files + R2 綁定）
WRANGLER = FILES_DIR / "node_modules" / "wrangler" / "bin" / "wrangler.js"
BUCKET = "habi-forms-internal"
BLOBS = REPO / "docs" / "internal" / "f"
SYNCED = REPO.parent / "內部文件" / ".r2_synced.json"   # 已經在 R2 上的檔名（放在 repo 外）


def wrangler(*args):
    r = subprocess.run([NODE, str(WRANGLER), *args], cwd=FILES_DIR, capture_output=True, text=True,
                       encoding="utf-8", errors="replace")
    return r.returncode, (r.stdout + r.stderr).strip()


def r2_sync():
    """把新的加密檔傳上 R2、刪走已下架的。全部成功才回傳 True（之後才更新網站清單）。"""
    import json
    from concurrent.futures import ThreadPoolExecutor
    if not WRANGLER.exists():
        raise RuntimeError("找不到 wrangler（repo/files/node_modules）。請叫 Claude 重新安裝。")
    done = set(json.loads(SYNCED.read_text("utf-8"))) if SYNCED.exists() else set()
    local = {p.name for p in BLOBS.glob("*.bin")}
    todo, gone = sorted(local - done), sorted(done - local)
    if not todo and not gone:
        return True
    if todo:
        print(f"正在把 {len(todo)} 份加密檔傳上雲端儲存（R2）……")
    failed, count = [], [0]

    def put(name):
        for attempt in range(3):
            code, out = wrangler("r2", "object", "put", f"{BUCKET}/f/{name}", "--file", str(BLOBS / name),
                                 "--content-type", "application/octet-stream", "--remote")
            if code == 0:
                return name, None
        return name, out[-300:]

    def save():
        SYNCED.write_text(json.dumps(sorted(done)), "utf-8")

    with ThreadPoolExecutor(6) as ex:
        for name, err in ex.map(put, todo):
            count[0] += 1
            if err:
                failed.append((name, err))
            else:
                done.add(name)
            if count[0] % 50 == 0:
                save(); print(f"  {count[0]} / {len(todo)}")
    save()
    if failed:
        print(f"\n有 {len(failed)} 份傳不上去，網站暫時不更新（再執行一次會從中斷的地方繼續）。")
        print("如果一直失敗，請把這個視窗截圖給 Claude：\n  " + failed[0][1])
        return False
    for name in gone:                      # 新檔全部上去之後才刪舊檔
        code, _ = wrangler("r2", "object", "delete", f"{BUCKET}/f/{name}", "--remote")
        if code == 0:
            done.discard(name)
    save()
    return True


def upload(msg):
    if not r2_sync():
        return
    git("add", "docs/internal")
    if not subprocess.run([GIT, "diff", "--cached", "--quiet", "--", "docs/internal"], cwd=REPO).returncode:
        print("文件沒有改動，不用上載。")
        return
    print("正在上載到網站……")
    git("commit", "-m", msg, "--", "docs/internal")
    git("pull", "--rebase", "--autostash")
    git("push")
    print("完成！大約 1-2 分鐘後網站會更新。")


def encrypt(new_password):
    import encrypt_internal as E
    sys.argv = ["encrypt_internal.py"] + (["--new-password"] if new_password else [])
    E.main()


def main():
    cmd = sys.argv[1] if len(sys.argv) > 1 else ""
    try:
        if cmd == "update":
            import portal_import
            found = False
            for co in ("CTF", "AIA", "AXA", "GENERALI", "FWD", "FWDB", "PRU"):     # 有 portal_js/<公司>_list.js 的公司
                if portal_import.import_company(co) is not None:
                    found = True
            if not found:
                print("「下載」資料夾沒有 Claude 下載的後台文件，只會重新加密「內部文件」資料夾。\n")
            encrypt(False)
            upload("更新內部文件")
        elif cmd == "r2":
            print("完成。" if r2_sync() else "未完成。")
        elif cmd == "password":
            encrypt(True)
            upload("更換內部文件密碼")
        else:
            print(__doc__)
    except SystemExit as e:
        if e.code not in (None, 0):
            print(e.code if isinstance(e.code, str) else "已停止。")
    except Exception as e:
        print(f"\n出錯了，請把這個視窗截圖給 Claude：\n{type(e).__name__}: {e}")


if __name__ == "__main__":
    main()
