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


def running_ae():
    command = ("[Console]::OutputEncoding=[System.Text.Encoding]::UTF8; "
               "Get-Process | Where-Object { $_.ProcessName -eq 'AfterFX' } | "
               "ForEach-Object { '{0}|{1}' -f $_.Id,$_.Path }")
    try:
        result = subprocess.run(["powershell.exe", "-NoProfile", "-NonInteractive", "-Command", command],
            capture_output=True, encoding="utf-8-sig", errors="replace", timeout=12,
            creationflags=subprocess.CREATE_NO_WINDOW)
    except (OSError, subprocess.SubprocessError) as exc:
        raise LoopError("无法确认 After Effects 进程状态，已取消启动以保护现有工程。") from exc
    if result.returncode:
        raise LoopError("无法确认 After Effects 进程状态，已取消启动以保护现有工程。")
    entries = []
    for line in result.stdout.splitlines():
        pid, sep, path = line.partition("|")
        if sep and pid.strip().isdigit():
            entries.append((int(pid), Path(path.strip()) if path.strip() else None))
    return entries


def find_ae(active=False):
    from winreg import HKEY_LOCAL_MACHINE, OpenKey, QueryValue
    candidates = []
    running = running_ae()
    if active:
        paths = [path for _, path in running if path and path.name.lower() == "afterfx.exe"]
        if len(running) != 1 or len(paths) != 1:
            raise LoopError("当前合成模式需要唯一运行中的 AE 主进程。")
        candidates += paths
    else:
        if running:
            pids = ", ".join(str(pid) for pid, _ in running)
            raise LoopError(f"检测到 AE 正在运行（PID {pids}），已跳过独立启动以避免并行占用内存。请使用当前合成或等现有 AE 任务结束。")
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
    """Return physical/commit availability and MiB above a system reserve."""
    import ctypes
    class Status(ctypes.Structure):
        _fields_=[("length",ctypes.c_uint32),("load",ctypes.c_uint32)]+[
            (name,ctypes.c_uint64) for name in ("total_phys","avail_phys","total_page_file",
                "avail_page_file","total_virtual","avail_virtual","avail_extended")]
    info=Status()
    info.length=ctypes.sizeof(info)
    if not ctypes.windll.kernel32.GlobalMemoryStatusEx(ctypes.byref(info)):
        raise LoopError("无法读取可用内存，已取消 AE 启动。")
    total=info.total_phys>>20
    reserve=max(4096,min(8192,total//5))
    physical=info.avail_phys>>20
    page_file=info.avail_page_file>>20
    return dict(physical=physical,pageFile=page_file,reserve=reserve,
                headroom=min(physical,page_file)-reserve)


def required_headroom(fields):
    asset_bytes=fields.get("assetBytes",0)
    if type(asset_bytes) is not int or asset_bytes<0:
        raise LoopError("素材体积信息无效，已取消 AE 启动。")
    return 4096 if asset_bytes>=512*1024*1024 or fields.get("fullCheck") else 2048


def require_memory(fields):
    state=memory_headroom()
    minimum=required_headroom(fields)
    if state["headroom"]<minimum:
        required=(state["reserve"]+minimum)/1024
        raise LoopError("内存保护已暂缓启动 AE。"
            f"当前物理可用 {state['physical']/1024:.1f} GiB，提交余量 {state['pageFile']/1024:.1f} GiB，"
            f"保留系统余量 {state['reserve']/1024:.1f} GiB 后未达本任务要求。"
            f"此任务至少需要约 {required:.1f} GiB 可用，请先等待或关闭其他高占用任务后重试。")
    return state


class PreviewBudget:
    """Pause previews below task headroom and resume after cache release restores a buffer."""
    def __init__(self,run,minimum):
        self.run=run
        self.minimum=minimum
        self.index=0
        self.waiting=False

    def update(self,free):
        if not self.waiting and free<self.minimum:
            (self.run/f"memory-{self.index}.low").touch(exist_ok=False)
            self.waiting=True
        elif self.waiting and free>=self.minimum+512:
            (self.run/f"memory-{self.index}.ok").touch(exist_ok=False)
            self.waiting=False
            self.index+=1


def refresh_preview_budget(budget):
    try:
        available=memory_headroom()["headroom"]
    except LoopError:
        available=-1
    budget.update(available)


def launch(work, fields, *, timeout=180, review=None):
    active = fields.get("mode")=="active"
    exe = find_ae(active)
    initial_memory=require_memory(fields)
    uid = secrets.token_hex(12)
    run = work / ("host-"+uid)
    run.mkdir(parents=True, exist_ok=False)
    reply, script = run/"reply.json", run/"run.jsx"
    payload = dict(fields, token=uid, reply=reply.as_posix(), images=(run/"proof").as_posix())
    pending=run/"frames.json"
    if review:payload["gate"]=pending.as_posix()
    budget=PreviewBudget(run,required_headroom(fields))
    budget.update(initial_memory["headroom"])
    payload["memory"]=(run/"memory-").as_posix()
    script.write_text(program(payload),encoding="utf-8-sig")
    env = os.environ.copy()
    if not active:
        env["AE_EXHIBIT_SESSION"]=uid
    running=running_ae()
    if active:
        if len(running)!=1 or not running[0][1] or os.path.normcase(str(running[0][1]))!=os.path.normcase(str(exe)):
            raise LoopError("AE 进程在任务准备期间发生变化，已取消发送。")
    elif running:
        pids=", ".join(str(pid) for pid, _ in running)
        raise LoopError(f"检测到 AE 正在运行（PID {pids}），已取消独立启动以避免并行占用内存。")
    proc = subprocess.Popen([str(exe), *([] if active else ["-m"]), "-r", str(script)],
        cwd=run, env=env, stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL, creationflags=subprocess.CREATE_NO_WINDOW)
    start = time.monotonic()
    ended = None
    decided=False;problem=None
    while time.monotonic()-start<timeout:
        if not decided and not pending.is_file():
            refresh_preview_budget(budget)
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
                if fields.get("fullCheck") and not (snapshot.get("reel") and snapshot.get("muted")):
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
