"""One LAN entry point for the existing workspaces and team installation."""
import argparse
import ipaddress
import os
from pathlib import Path
import subprocess
import sys
import time

import psutil

root = Path(__file__).resolve().parent
os.chdir(root)
parser = argparse.ArgumentParser()
parser.add_argument("action", choices=("start", "status", "stop"))
parser.add_argument("--address", type=ipaddress.IPv4Interface, required=True, help="LAN IPv4/prefix")
parser.add_argument("--http", action="store_true", help="Plain HTTP for isolated LAN tests only")
parser.add_argument("--port", type=int, default=7436)
parser.add_argument("--data", type=Path, default=root / ".lab")
args = parser.parse_args()
site = args.data.resolve() / "stage2"
tools = root / ".lab" / "tools"
gateway = tools / "caddy.exe"
stamp = site / "gateway.pid"
host = str(args.address.ip)
scheme = "http" if args.http else "https"
address = f"{scheme}://{host}:{args.port}/"
env = dict(os.environ, NBIM2_PUBLIC_HOST=host, NBIM2_DIST=str(site / "dist"),
           STUDIO_BIND=host if not args.address.ip.is_loopback else "",
           STUDIO_NET=str(args.address.network), STUDIO_PORT=str(args.port),
           TRIAL_PORT=str(args.port + 1), TEAM_PORT=str(args.port + 2))
env.pop("NBIM2_COOKIE_NAMESPACE", None)
env["NBIM2_LAN_HTTP"] = "1" if args.http else "0"


def running():
    if stamp.exists():
        pid, born, *_ = stamp.read_text().split()
        try:
            proc = psutil.Process(int(pid))
            if proc.create_time() == float(born) and Path(proc.exe()) == gateway:
                return proc
        except psutil.NoSuchProcess:
            pass


def local(profile, port, data, **extra):
    config = dict(env, NBIM2_PORT=port, NBIM2_PROFILE=profile, NBIM2_DATA_ROOT=str(data), **extra)
    subprocess.run([sys.executable, "-B", "-X", "utf8", "manage.py", "local", args.action],
                   stdout=subprocess.DEVNULL if args.action == "start" else None, env=config, check=True)


proc = running()
if args.action == "start":
    if proc:
        sys.exit("Studio is already running.")
    if not args.address.network.is_private or args.address.network.prefixlen < 8:
        sys.exit("Use a local interface and its LAN prefix.")
    for db in (site / "data", site.parent / "managed"):
        if not (db / "nbim2.sqlite3").is_file():
            sys.exit(f"Missing existing database in {db}")
    gateway_config = "review/Studio.http.Caddyfile" if args.http else "review/Studio.Caddyfile"
    config = ["--config", gateway_config, "--adapter", "caddyfile"]
    with (site / "gateway.log").open("ab") as log:
        if subprocess.run([gateway, "validate", *config], env=env, stdout=log, stderr=log).returncode:
            sys.exit(f"Invalid gateway configuration; see {log.name}")
elif args.action == "stop" and proc:
    proc.terminate()
    proc.wait(5)
    stamp.unlink()

local("lab", env["TRIAL_PORT"], site / "data", NBIM2_COOKIE_NAMESPACE="stage2")
local("managed", env["TEAM_PORT"], site.parent)

if args.action == "start":
    with (site / "gateway.log").open("ab") as log:
        child = subprocess.Popen([gateway, "run", *config], env=env, stdin=subprocess.DEVNULL,
                                 stdout=log, stderr=log, creationflags=subprocess.CREATE_NO_WINDOW)
    time.sleep(1)
    if child.poll() is not None:
        sys.exit(f"Gateway failed; see {site / 'gateway.log'}")
    stamp.write_text(f"{child.pid} {psutil.Process(child.pid).create_time()} {address}")
elif args.action == "status" and proc:
    saved = stamp.read_text().split()
    if len(saved) == 3:
        address = saved[2]
print(address if running() else "Studio offline")
