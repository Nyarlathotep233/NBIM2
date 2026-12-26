# 第三方组件与素材

本项目的许可证不替代第三方软件或素材的授权。以下是查找原始许可和随包声明的索引，并非这些许可证的替代文本。

## 示例与缩略图

[示例来源、署名和修改说明](docs/samples.md) 涵盖 [办公楼、双拼住宅和简单建筑](web/samples/) 三张预览图。办公楼模型来自 RWTH Aachen University，见 [DigitalHub MIT 许可全文](docs/DigitalHub.LICENSE)；另两项来自 buildingSMART，见 [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)。发布含这些预览图的站点时，请一并提供来源说明和适用的许可。

## 前端和 SDK

版本和依赖关系见 [package.json](package.json) 与 [package-lock.json](package-lock.json)。例如 Three.js、three-mesh-bvh 和 glTF Transform 采用 MIT；Babylon.js、3D Tiles Renderer、Rapier 和 Apache ECharts 采用 Apache-2.0。其他组件及其依赖的许可请查阅对应发行包。

| 分发物 | 构建或导出时生成的第三方声明 |
| --- | --- |
| 工作室（`npm run build`） | `dist/assets/license.md` |
| 独立 SDK（`npm run sdk`） | `dist/esm/.vite/license.md`；复制 SDK 时注意保留隐藏目录中的声明 |
| [场景浏览包](review/delivery.py) | ZIP 内的 `sdk/license.md`，来自 SDK 构建 |

[构建插件](vite.notice.ts) 在上述前两份清单中追加 NBIM2 自有代码的 AGPL-3.0 许可和源码地址、ECharts 的 NOTICE、d3 许可和 [模型解码器声明](docs/codec-notices.txt)，涉及 Draco、Basis Universal、转码器封装、meshoptimizer 和 Zstandard。请随分发物保留相应声明。SDK 的依赖清单不覆盖用户放入场景的模型、图片、视频或地理数据。

## 后端与可选工具

Python 依赖见 [requirements.txt](requirements.txt)。其中 [IfcOpenShell](https://github.com/IfcOpenShell/IfcOpenShell) 的 Python 发行包标注为 LGPL-3.0-or-later。模型处理还可调用 Node.js 和 glTF Validator、[Blender](https://www.blender.org/about/license/)（FBX）以及 [FFmpeg 的 ffprobe](https://ffmpeg.org/legal.html)（视频）。本源码目录不含这些工具的可执行文件。

若另行发布容器、安装包或预装运行环境，请按实际包含的软件版本、编译选项和原生库核对许可、声明及源代码提供要求。仅附前端的 `license.md` 不覆盖这些组件。
