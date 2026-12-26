# HTTPS 共享体验与团队服务

本目录是可选部署模板。默认本机试用不需要它。先按[快速启动](../README.md#快速启动)安装依赖并完成工作室、SDK 构建。以下示例使用 bash 和 Caddy 2，要求反向代理和两个上游运行于同一主机。

| 入口 | 内部监听 | 存储（相对数据根目录） |
| --- | --- | --- |
| `/`、`/experience/` | 127.0.0.1:7416 | 独立的共享体验库 |
| `/login/`、`/platform/login/`、`/team/` | 127.0.0.1:7418 | `managed/`，团队身份和项目 |

**请用新的空目录。** `share_trial` 会把指定试用库里已有的场景、模型和资源合并到公共体验广场，持口令者可以查看、上传、编辑、下载及删除公共内容。不要在个人工作区或真实业务数据目录上执行。团队服务不使用体验口令。

## 1. 准备独立环境

以下配置供两个服务和各自的 worker 使用。将示例主机名替换成自己的域名，不带协议、路径或端口。数据目录须由服务账号控制，不可通过静态文件服务器访问。

```sh
umask 077
export DJANGO_SETTINGS_MODULE=deploy.settings
export NBIM2_PUBLIC_HOST=studio.example.org
export NBIM2_DATA_ROOT="$HOME/nbim2-public-data"
mkdir -m 700 "$NBIM2_DATA_ROOT"
```

生成一次随机体验口令。下面命令把完整链接保存为受限文件，并只将摘要返回给 shell。不要把完整链接放在 README、公开日志、截图或工单里。

```sh
export NBIM2_TRIAL_DIGEST="$(python - <<'PY'
import hashlib, os, secrets
from pathlib import Path
secret = secrets.token_urlsafe(32)
path = Path(os.environ["NBIM2_DATA_ROOT"]) / "experience-link.txt"
with path.open("x", encoding="ascii") as stream:
    stream.write("https://" + os.environ["NBIM2_PUBLIC_HOST"] + "/experience/#key=" + secret + "\n")
print(hashlib.sha256(secret.encode()).hexdigest())
PY
)"
```

把 `NBIM2_TRIAL_DIGEST` 保存在体验服务的受保护环境配置中，重启时使用同一值。仅将 `experience-link.txt` 的内容发给获准共同编辑的人。打开完整链接会移除地址中的片段并通过 POST 交换有效期为 24 小时的签名 Cookie；也可以在入口手输口令。更换口令时用新口令的摘要重新启动体验服务，原凭证失效。不要在查询参数中传入口令。

## 2. 初始化与启动

以下初始化命令各运行一次。若要使用首页示例，在体验环境执行 `python -m checks.samples`。迁移、样例和服务必须使用同一数据根目录。

```sh
NBIM2_PROFILE=lab python manage.py migrate
NBIM2_PROFILE=lab python manage.py share_trial
NBIM2_PROFILE=managed python manage.py migrate
NBIM2_PROFILE=managed python manage.py createsuperuser
```

分别在四个持有对应配置的终端或服务单元中运行以下命令。团队进程无需体验摘要。不要向公网直接开放上游端口。这里用 `serve` 启动 Waitress，由 HTTPS 反向代理终止 TLS。

```sh
NBIM2_PROFILE=lab python manage.py serve
NBIM2_PROFILE=lab python manage.py db_worker --interval 1
NBIM2_PROFILE=managed python manage.py serve
NBIM2_PROFILE=managed python manage.py db_worker --interval 1
```

## 3. 配置站点

在有正确域名解析和证书条件的主机上使用 [Caddyfile](Caddyfile)，让 Caddy 进程也能读取 `NBIM2_PUBLIC_HOST`。若已有反向代理，只合并新站点，不要覆盖其他配置。不要设置 `NBIM2_LAN_HTTP`，不要把 `manage.py` 的默认试用配置或局域网脚本直接暴露到公网。

检查未持口令时 `/api/session` 返回 403、有效链接进入广场并移除片段、团队仍需单独登录。上线前按实际规模设置访问范围、上传与转换资源限制、进程守护和数据备份。处理不可信文件时，应隔离转换环境、文件权限和外网访问。该示例不包含托管服务、真实证书、凭据或生产容量配置。

## 附：Windows 隔离局域网

根目录 `studio.py` 是可选的局域网启动器，依赖 `.lab/tools/caddy.exe`、`.lab/stage2/dist/` 构建目录，以及 `.lab/stage2/data/` 和 `.lab/managed/` 两套已初始化的存储。它与本页 HTTPS 口令入口不是同一配置。全新克隆用 `manage.py local start` 即可，无须准备该布局。

## 源代码和授权

此开源版本的自有代码依 [AGPL-3.0-only](../LICENSE) 提供，商业授权另行洽谈。若部署修改版，须向远程交互用户提供对应版本源码的获取途径。请将工作室和构建声明中的源码地址更新为实际部署版本的源码地址，不要附带用户数据、密钥和私有配置。保留[第三方许可和素材署名](../THIRD_PARTY_NOTICES.md)。
