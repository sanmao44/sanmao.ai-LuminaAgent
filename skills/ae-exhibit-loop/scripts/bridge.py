"""Small local AfterFX launcher. Input is data, never JSX from a plan."""
import json
import os
from pathlib import Path
import secrets
import subprocess
import time

AE = Path(__file__).resolve().parent / "ae"


class LoopError(Exception):
    pass


def load(path):
    def unique(pairs):
        out = {}
        for k, v in pairs:
            if k in out:
                raise LoopError(f"重复的 JSON 字段 {k}")
            out[k] = v
        return out
    if path.stat().st_size > 16 * 1024 * 1024:
        raise LoopError("任务文件过大")
    return json.loads(path.read_text(encoding="utf-8-sig"), object_pairs_hook=unique,
                      parse_constant=lambda s: (_ for _ in ()).throw(LoopError("数值无效")))


def save(path, value):
    with path.open("x", encoding="utf-8") as f:
        json.dump(value, f, ensure_ascii=False, separators=(",", ":"), allow_nan=False)


def find_ae(active=False):
    from winreg import HKEY_LOCAL_MACHINE, OpenKey, QueryValue
    candidates = []
    if active:
        running = subprocess.run(["powershell.exe","-NoProfile","-NonInteractive","-Command",
           "[Console]::OutputEncoding=[System.Text.Encoding]::UTF8; Get-Process -Name AfterFX -ErrorAction SilentlyContinue | ForEach-Object { $_.Path }"],
           capture_output=True, encoding="utf-8-sig", errors="replace", timeout=12,
           creationflags=subprocess.CREATE_NO_WINDOW).stdout.strip().splitlines()
        paths = [Path(x) for x in running if x.lower().endswith("afterfx.exe")]
        if len(paths) != 1:
            raise LoopError("当前合成模式需要唯一运行中的 AE 主进程。")
        candidates += paths
    else:
        try:
            with OpenKey(HKEY_LOCAL_MACHINE, r"SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths\AfterFX.exe") as key:
                candidates.append(Path(QueryValue(key,None).strip('"')))
        except OSError:
            pass
        candidates += sorted((Path(os.environ["ProgramFiles"]) / "Adobe").glob(
            "Adobe After Effects 20??/Support Files/AfterFX.exe"), reverse=True)
    for f in candidates:
        if f.is_file() and f.name.lower()=="afterfx.exe" and f.parent.name=="Support Files" and not str(f).startswith("\\\\"):
            command = f.with_suffix(".com")
            return f if active or not command.is_file() else command
    raise LoopError("未找到本机 Adobe After Effects。")


def program(payload):
    template = (AE / "host.jsx").read_text(encoding="utf-8")
    for part in ("inspect","clock","controls","atlas","signal","frame","motion","responses","revision"):
        code = (AE / (part+".jsxinc")).read_text(encoding="utf-8")
        template = template.replace("/* @"+part+" */", code)
    # No expression, tool name, or statement is interpolated from the design or model.
    literal = json.dumps(payload, ensure_ascii=True, allow_nan=False, separators=(",", ":"))
    return template.replace("/* @payload */", literal)


def memory_headroom():
    """MiB available above a reserve for AE's next render and local inspection."""
    import ctypes
    class Status(ctypes.Structure):
        _fields_=[("length",ctypes.c_uint32),("load",ctypes.c_uint32)]+[
            (name,ctypes.c_uint64) for name in ("total","free","limit","commit","space","address","extended")]
    info=Status()
    info.length=ctypes.sizeof(info)
    if not ctypes.windll.kernel32.GlobalMemoryStatusEx(ctypes.byref(info)):
        raise LoopError("无法读取可用内存，暂缓逐帧检查")
    reserve=max(1536,min(4096,(info.total>>20)//8))
    return (min(info.free,info.commit)>>20)-reserve


class PreviewBudget:
    """Signal pressure between frames. Only a matching host can resume its own batch."""
    def __init__(self,run):
        self.run=run
        self.index=0
        self.waiting=False

    def update(self,free):
        if not self.waiting and free<0:
            (self.run/f"memory-{self.index}.low").touch(exist_ok=False)
            self.waiting=True
        elif self.waiting and free>=256:
            (self.run/f"memory-{self.index}.ok").touch(exist_ok=False)
            self.waiting=False
            self.index+=1


def launch(work, fields, *, timeout=180, review=None):
    active = fields.get("mode")=="active"
    exe = find_ae(active)
    uid = secrets.token_hex(12)
    run = work / ("host-"+uid)
    run.mkdir(parents=True, exist_ok=False)
    reply, script = run/"reply.json", run/"run.jsx"
    payload = dict(fields, token=uid, reply=reply.as_posix(), images=(run/"proof").as_posix())
    pending=run/"frames.json"
    if review:payload["gate"]=pending.as_posix()
    budget=PreviewBudget(run) if review and fields.get("fullCheck") else None
    if budget:
        budget.update(memory_headroom())
        payload["memory"]=(run/"memory-").as_posix()
    script.write_text(program(payload),encoding="utf-8-sig")
    env = os.environ.copy()
    if not active:
        env["AE_EXHIBIT_SESSION"]=uid
    proc = subprocess.Popen([str(exe), *([] if active else ["-m"]), "-r", str(script)],
        cwd=run, env=env, stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL, creationflags=subprocess.CREATE_NO_WINDOW)
    start = time.monotonic()
    ended = None
    decided=False;problem=None
    while time.monotonic()-start<timeout:
        if budget and not decided and not pending.is_file():
            budget.update(memory_headroom())
        if review and not decided and pending.is_file():
            try:
                snapshot=load(pending)
            except (json.JSONDecodeError,UnicodeError,PermissionError):
                time.sleep(.1)
                continue
            verdict="hold"
            try:
                if snapshot.get("run")!=uid:raise LoopError("预览与本次任务不符")
                paths=[snapshot["view"],snapshot["reference"],*snapshot["frames"],*snapshot.get("reel",[])]
                paths.extend(snapshot.get("muted",[]))
                paths.extend(snapshot.get("baseline",[]))
                if budget and not (snapshot.get("reel") and snapshot.get("muted")):
                    raise LoopError("逐帧或总控检查未完成")
                for action in snapshot.get("responses",[]):paths.extend(action["frames"])
                if not all(Path(p).resolve().parent==run.resolve() and Path(p).suffix.lower()==".png" for p in paths):
                    raise LoopError("预览路径与当前任务不符")
                if review(snapshot):verdict="accept"
            except Exception as exc:
                problem=str(exc)
            (run/("frames.json."+verdict)).touch(exist_ok=False)
            decided=True
        if reply.is_file():
            try:
                res = load(reply)
            except (json.JSONDecodeError,UnicodeError,PermissionError):
                time.sleep(.15)
                continue
            if res.get("run")!=uid:
                raise LoopError("响应与本次操作不符。")
            if active:
                # Let the command sender leave before trying the next page in a batch.
                try:proc.wait(timeout=3)
                except subprocess.TimeoutExpired:pass
            else:
                try:
                    proc.wait(timeout=15)
                except subprocess.TimeoutExpired:
                    raise LoopError("AE 已回执但独立进程尚未退出，请先核对，避免重复创建。")
            if not res.get("ok"):
                raise LoopError(f"AE 第 {res.get('line')} 行 · {res.get('error')}")
            if problem is not None:raise LoopError("预览检查失败，本轮未交付。"+problem)
            if review and not decided:raise LoopError("缺少画面检查回执")
            return res
        if not active and proc.poll() is not None:
            ended=ended or time.monotonic()
            if proc.returncode==31:
                raise LoopError("请在 AE 的脚本和表达式中允许脚本写入文件，当前设置未改动。")
            if time.monotonic()-ended>20:
                break
        time.sleep(.2)
    raise LoopError(f"未取得 AE 回执。请检查写入权限和模态对话框，勿重复发送。任务 {run}")
