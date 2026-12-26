"""Explicit, per-data-store local processes. No auto-start or service installation."""
import _thread
import json
import os
import socket
import subprocess
import sys
import threading
import time
from datetime import datetime
from uuid import uuid4

import psutil
from django.conf import settings
from django.core.files import locks


RUN = settings.LAB / "run"
ROLES = ("web", "worker")


def owner(role):
    path = RUN / (role + ".json")
    if not path.exists():
        return None
    state = json.loads(path.read_text(encoding="utf-8"))
    try:
        proc = psutil.Process(state["pid"])
        if proc.create_time() == state["born"] and proc.cmdline()[-3:] == ["local", role, state["id"]]:
            return state
    except psutil.NoSuchProcess:
        pass
    return None


def listening(port):
    with socket.socket() as sock:
        sock.settimeout(1)
        return sock.connect_ex(("127.0.0.1", port)) == 0


def run(role, key, serve):
    import django
    from django.core.management import call_command

    django.setup()
    proc = psutil.Process()
    state = dict(id=key, pid=proc.pid, born=proc.create_time(), port=settings.PORT)
    stamp = RUN / (role + ".json")
    stop = RUN / (key + ".stop")

    def watch_stop():
        while not stop.exists():
            time.sleep(1)
        # Deliver the same cooperative shutdown as Ctrl+C, not TerminateProcess.
        # db_worker finishes the active conversion before exiting.
        _thread.interrupt_main()

    with (RUN / (role + ".lock")).open("a+b") as lock:
        if not locks.lock(lock, locks.LOCK_EX | locks.LOCK_NB):
            raise SystemExit("另一个进程仍在运行。")
        temp = RUN / (key + ".tmp")
        temp.write_text(json.dumps(state), encoding="utf-8")
        temp.replace(stamp)
        print(datetime.now().isoformat(), role, proc.pid, "started")
        threading.Thread(target=watch_stop, daemon=True).start()
        try:
            if role == "web":
                serve()
            else:
                call_command("db_worker", "--interval", "1", "--verbosity", "0")
        finally:
            print(datetime.now().isoformat(), role, proc.pid, "stop requested" if stop.exists() else "exited")
            stop.unlink(missing_ok=True)
            stamp.unlink(missing_ok=True)


def start(role):
    state = owner(role)
    if state:
        if state["port"] != settings.PORT or (RUN / (state["id"] + ".stop")).exists():
            raise SystemExit(f"{role} 仍在运行或退出中，请先查看 local status。")
        if role == "web" and not listening(settings.PORT):
            raise SystemExit("应用进程存在但端口未响应，请检查 web.log。")
        return
    if role == "web" and listening(settings.PORT):
        raise SystemExit(f"端口 {settings.PORT} 已被占用，未接管已有服务。")
    key = uuid4().hex
    log = RUN / (role + ".log")
    # Give the Windows venv launcher a hidden console its child can inherit.
    # DETACHED_PROCESS leaves the child free to allocate a visible terminal.
    detach = ({"creationflags": subprocess.CREATE_NO_WINDOW | subprocess.CREATE_NEW_PROCESS_GROUP}
              if os.name == "nt" else {"start_new_session": True})
    with log.open("ab") as stream:
        child = subprocess.Popen(
            [sys.executable, "-u", "-X", "utf8", str(settings.BASE_DIR / "manage.py"), "local", role, key],
            stdin=subprocess.DEVNULL, stdout=stream, stderr=stream, **detach)
    deadline = time.monotonic() + 15
    while time.monotonic() < deadline and child.poll() is None:
        state = owner(role)
        if state and state["id"] == key and (role != "web" or listening(settings.PORT)):
            return
        time.sleep(.2)
    raise SystemExit(f"{role} 未确认启动，请检查 {log} 和 local status。")


def control(args, serve):
    RUN.mkdir(exist_ok=True)
    if len(args) == 2 and args[0] in ROLES and len(args[1]) == 32 and args[1].isalnum():
        return run(*args, serve)
    if args not in (["start"], ["stop"], ["status"]):
        raise SystemExit("用法：python manage.py local start | status | stop")
    print(f"{settings.PROFILE} · {RUN}")
    if args == ["start"]:
        import django
        from django.core.management import call_command

        django.setup()
        if not (settings.DIST / "index.html").is_file():
            raise SystemExit("请先构建前端。")
        call_command("migrate", "--check", "--no-input")
        for role in ROLES:
            start(role)
    elif args == ["stop"]:
        for role in ROLES:
            state = owner(role)
            if state:
                (RUN / (state["id"] + ".stop")).touch()
        deadline = time.monotonic() + 8
        while any(map(owner, ROLES)) and time.monotonic() < deadline:
            time.sleep(.25)
    for role in ROLES:
        state = owner(role)
        if not state:
            print(role, "未运行（未托管其他启动方式）")
            continue
        status = "运行中"
        if (RUN / (state["id"] + ".stop")).exists():
            status = "正在停止，等待当前任务结束"
        elif role == "web":
            status = f"http://127.0.0.1:{state['port']}/" if listening(state["port"]) else "端口未响应"
        print(role, state["pid"], status)
