# NBIM2

**在浏览器里编辑 BIM 与 GIS 场景，再把同一份场景嵌入自己的应用。**

NBIM2 是一套可自行部署的三维工作室、模型处理服务和 JavaScript SDK。它把模型版本、场景放置和构件引用分开保存。比如，同一栋楼可以在总图里放置两次，分别设置位置、材质和联动，而不必复制源文件。

[快速启动](#快速启动) · [团队与共享体验](#团队与共享体验) · [SDK](#在应用中打开场景) · [验证](#本地验证) · [授权](#许可与商业授权)

![NBIM2 工作室：左侧为 IFC 空间层级，中央为 WebGPU 视口，右侧为实例属性和模型统计](docs/studio.png)

*工作室实拍 · [RWTH Aachen University 的 DigitalHub 办公楼](docs/samples.md)，使用公开的 IFC 文件转换并渲染。[模型许可](docs/DigitalHub.LICENSE)*

## 可以做什么

| 工作流 | 能力 |
| --- | --- |
| 模型入库 | 导入 IFC、GLB、glTF、FBX 和 3D Tiles；管理模型、版本和转换任务。 |
| BIM 检查 | 从空间层级、类型或 GlobalId 定位构件，查看源属性，剖切、量测，关联图纸与三维对象。 |
| 空间创作 | 组织实例与子场景，调整材质、灯光和环境；叠加底图、地形与空间图形，配置坐标和配准。 |
| 交互与展示 | 保存视点，制作动画、标签和数据组件，通过选择集、触发器与事件组织交互。 |
| 复用与交付 | 保存、重开和预览场景，通过 SDK 加载有权限的项目，或导出自托管浏览包。 |

项目仍在开发中。不同格式保留的信息不同；导入普通网格不等于获得 IFC 构件语义。仓库不附带用户账号、业务场景、模型原件或在线服务密钥。

## 快速启动

本地验证环境：Windows、Python 3.13、Node.js 25、npm 11、Chrome。使用支持 WebGPU 的浏览器和显卡，或从 [WebGL 2 入口](http://127.0.0.1:7416/?backend=webgl2) 进入。以下命令从仓库根目录执行。

```sh
git clone https://github.com/Nyarlathotep233/NBIM2-OpenSource.git
cd NBIM2-OpenSource
python -m venv .venv
```

激活虚拟环境：PowerShell 使用 `.\.venv\Scripts\Activate.ps1`，bash 使用 `source .venv/bin/activate`。也可以直接用虚拟环境中的 Python 运行下列命令。

```sh
python -m pip install -r requirements.txt
npm ci
npm run build
npm run sdk
python manage.py migrate
python manage.py local start
```

打开 **[空间工作室](http://127.0.0.1:7416/)** → **新建空场景** → 上传自己的模型 → 等待转换完成 → 选中构件或整个放置 → 保存并预览。按 **Ctrl+K** 查找工具。试用项目与当前浏览器会话关联，复制地址不会授予其他人访问权限。

想从截图中的办公楼开始？在同一环境执行：

```sh
python -m checks.samples --sample DigitalHub2
```

完成后回到首页点击「办公楼」。不指定 `--sample` 会下载并转换全部四份公开 IFC，包括同一办公楼的两个版本。**首页展示的是缩略图，首次打开对应示例前需先准备文件。** 见[样例来源、校验与许可](docs/samples.md)。

- `python manage.py local status` 和 `python manage.py local stop` 分别查看、停止当前环境的 Web 服务与后台转换进程。前台调试时也可以在两个终端分别运行 `python manage.py serve` 和 `python manage.py db_worker --interval 1`。
- 工作室和 SDK 共用 `dist/`。修改前端后先执行 `npm run build`，**再**执行 `npm run sdk`，后者生成预览和导出所需的 `dist/esm/`。
- FBX 需要将 `NBIM2_BLENDER` 指向 Blender 可执行文件（5.0）；视频需在 PATH 中提供 `ffprobe`。包含外部贴图的 glTF 或 FBX 请保留相对路径及大小写，打成单入口 ZIP。只处理有权使用的文件。
- 需要换端口或存储位置时，在初始化前设置 `NBIM2_PORT`、`NBIM2_DATA_ROOT`。并行运行多个副本请使用独立的数据目录、端口和 `NBIM2_COOKIE_NAMESPACE`，同一主机的不同端口会共享 Cookie。

## 团队与共享体验

默认的 `lab` 是本机试用环境，不要直接暴露到公网。团队模式使用独立的数据库、账号、会话和资源目录。**平台管理员不会自动获得项目内容权限。**

在已激活同一虚拟环境的另一个 PowerShell 终端中执行（bash 用 `export NBIM2_PROFILE=managed` 设置环境变量）：

```powershell
$env:NBIM2_PROFILE = 'managed'
python manage.py migrate
python manage.py createsuperuser
python manage.py local start
```

1. 在[平台管理](http://127.0.0.1:7418/platform/login/)创建租户并指定首位管理员。没有默认账号和密码。
2. 从[团队登录](http://127.0.0.1:7418/login/)进入，创建企业、项目和账号，再为项目成员分配查看或编辑权限。
3. 在「我的项目」进入工作室。运维命令需保留对应的 `NBIM2_PROFILE`。

还可以把**有口令的共享体验广场**与团队登录放在同一 HTTPS 站点。持有体验链接的访客共同编辑广场，不能凭此访问团队项目。见[部署说明和反向代理示例](deploy/README.md)。

默认数据目录是 `.lab/`，团队数据在其下的 `managed/`。备份前停止相应服务，妥善保存整个数据目录，包括数据库、文件和密钥。源码版本不能恢复运行数据。不要把数据目录或体验链接提交到 Git。

## 在应用中打开场景

[独立 SDK 示例页](http://127.0.0.1:7416/host)和工作室共用运行时。下面的代码用于同源页面，传入当前会话有权访问的项目和场景 ID。可从已保存场景的地址读取 `project` 与 `scene`。

```js
import { connect } from '/assets/sdk.js'

export async function mountScene(canvas, projectId, sceneId) {
  const viewer = await connect(canvas, projectId, 'webgpu')
  try {
    const { document } = await viewer.scene(sceneId)
    await viewer.open(document)
    return () => viewer.dispose()
  } catch (error) {
    viewer.dispose()
    throw error
  }
}
```

卸载画布时调用返回的清理函数。项目模式下 SDK 不绕过登录和成员校验。独立集成时请保留整个 `dist/esm/` 目录，包括动态模块、解码器和许可文件。若只需展示已导出的静态浏览包，可通过 HTTP(S) 托管解压目录，使用 [`readDelivery`](web/sdk.ts) 读取快照；发布前检查包内的资源和属性是否允许公开。

## 代码导航

| 路径 | 内容 |
| --- | --- |
| [web/](web/) | TypeScript 编辑器、Three.js 视口、[SDK 入口](web/sdk.ts)与播放器 |
| [processor/](processor/) | IfcOpenShell 转换、几何、属性索引与模型包处理 |
| [review/](review/) | Django 服务、数据库迁移、团队权限、异步任务和[场景协议](review/scene.schema.json) |
| [checks/](checks/) | 公开样例准备、格式检查与 Playwright 工作流 |
| [deploy/](deploy/) | 共享体验入口和 HTTPS 双服务配置 |

## 本地验证

在**单独的试用数据目录**运行测试。下列命令需要网络来获取公开测试素材，浏览器脚本需要本机安装 Chrome，且试用服务和转换进程运行中。测试会在测试库内创建场景和资源，不要指向正式环境。

```sh
npm run check
python -m checks.samples
python -m checks.engineering images
python -m checks.engineering videos
python manage.py test review
node checks/sheets.mjs
node checks/library.mjs
```

浏览器脚本可通过 `BACKEND=webgl2` 或 `BACKEND=webgpu` 指定后端。团队权限测试在 `NBIM2_PROFILE=managed` 环境执行 `python manage.py test checks.team_access`。个别格式测试还需要可选工具或额外样例，具体以测试脚本为准。

## 许可与商业授权

NBIM2 自有代码采用双重授权方式：

- **开源使用**：按 [GNU AGPL v3.0（AGPL-3.0-only）](LICENSE) 使用、修改和分发。AGPL 允许商业使用。如果修改程序并通过网络提供交互服务，请按第 13 条向远程用户明确提供获取相应版本完整源代码的途径。
- **另行商业授权**：如需 AGPL 之外的许可，请联系[项目维护者](https://github.com/Nyarlathotep233)洽谈。商业授权以另行签订的协议为准。请勿在公开 Issue 中提交私有代码、模型或商业信息。

第三方组件、模型、缩略图及其他素材仍适用各自的许可，两种授权均不替代第三方条款。详见[第三方声明](THIRD_PARTY_NOTICES.md)和[样例说明](docs/samples.md)。
