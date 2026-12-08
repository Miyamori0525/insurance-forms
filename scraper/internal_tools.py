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


def upload(msg):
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
