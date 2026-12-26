# 示例模型与素材来源

仓库包含三张 [示例缩略图](../web/samples/)，不包含 IFC 原件或转换后的模型。缩略图由相应示例的三维视图渲染、取景并缩放为 JPEG；不是原始工程图。以下署名和许可也适用于这些图所用的模型。

| 入口 / 缩略图 | 模型与来源 | 署名与许可 |
| --- | --- | --- |
| 办公楼 · [DigitalHub2.jpg](../web/samples/DigitalHub2.jpg) | [DigitalHub，Version 2，DigitalHub_FM-ARC_v2.ifc](https://github.com/RWTH-E3D/DigitalHub/tree/36565d529b4dadeca625de2b793d7e16700171e9/Version_2) | © 2020 RWTH Aachen University - E3D Institute of Energy Efficiency and Sustainable Building。[MIT 许可原文](DigitalHub.LICENSE) |
| 双拼住宅 · [Duplex.jpg](../web/samples/Duplex.jpg) | [Duplex Apartment，Duplex_A_20110907.ifc](https://github.com/buildingsmart-community/Community-Sample-Test-Files/tree/9246c02f479e39f928ce11545f89c9b53023a932/IFC%202.3.0.1%20%28IFC%202x3%29/Duplex%20Apartment) | BSI (2020) "Duplex Apartment Test Files," buildingSMART International。[CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) |
| 简单建筑 · [Architectural.jpg](../web/samples/Architectural.jpg) | [Simple-Scene，Building-Architecture.ifc](https://github.com/buildingSMART/Certification-datasets/tree/5030f652e85d3e679b392fcb38bfa3328d6d9f79/IFC%204.3.2.0%20%28IFC%204.3%20ADD2%29/Simple-Scene) | © buildingSMART International Ltd.，[来源许可](https://github.com/buildingSMART/Certification-datasets/blob/5030f652e85d3e679b392fcb38bfa3328d6d9f79/LICENSE) · [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) |

## 准备示例

安装 Python 依赖后，在仓库根目录运行：

```sh
python -m checks.samples --sample Architectural
python -m checks.samples --sample Duplex
python -m checks.samples --sample DigitalHub2
```

[下载脚本](../checks/samples.py) 根据 [SHA-256 清单](../review/fixtures.py) 核对原件。请使用与示例服务相同的数据根目录（`NBIM2_DATA_ROOT`）。`samples/` 存放原件，`results/` 存放 [转换器](../processor/ifc.py) 生成的米制 GLB、构件索引和统计数据。原件不改写。仅需下载时加 `--inputs-only`；不指定 `--sample` 时还包括 [DigitalHub 第一版](https://github.com/RWTH-E3D/DigitalHub/tree/36565d529b4dadeca625de2b793d7e16700171e9/Version_1)，供版本对照。

## 可选测试素材

以下素材不随源码提供。部分可由 [checks/engineering.py](../checks/engineering.py) 按名称下载，其他需按相应脚本准备。发布衍生图片、场景或浏览包时，请保留所用素材的来源、许可、署名及修改说明。列出来源不表示原作者认可本项目。

| 测试 | 来源与许可 |
| --- | --- |
| IFC 机电、纹理 | `services` 下载同上游的 DigitalHubVent（MIT）和 Building-Hvac（CC BY 4.0）；[IFC 纹理测试](../checks/ifc_textures.py) 使用 [buildingSMART E.9 样例](https://github.com/buildingSMART/IFC4.x-specification-models/tree/56660530270b5b4b778362719ba6db5ecc9846c1/models/tessellated-shape-with-style)，仅作互操作验证，发布前请另核该版本条款。 |
| 大型 IFC | [GNI BIM Dataset](https://doi.org/10.5281/zenodo.19722012)，© 2026 Zijian Wang、Stefan Fuchs、Jiabin Wu、Sebastian Esser、Tamira Wrabel、André Borrmann，TUM Georg Nemetschek Institute，CC BY 4.0。 |
| glTF 材质与动画 | [Khronos glTF Sample Assets](https://github.com/KhronosGroup/glTF-Sample-Assets/tree/6927e3f720516e33929f0361d564a2c075f4b3d2/Models)：SheenChair（Wayfair）、AnimatedMorphCube 为 [CC0](https://creativecommons.org/publicdomain/zero/1.0/)；ABeautifulGame（ASWF、Ed Mackey）为 CC BY 4.0。Fox 模型为 CC0，动画与转换（tomkranis、AsoboStudio、scurest）为 CC BY 4.0。各模型授权不同，请查阅对应目录的 README。 |
| 纹理、视频、FBX | `images` 使用 [Poly Haven 素材](https://polyhaven.com/license)，`videos` 使用 [MDN Flower](https://github.com/mdn/interactive-examples/tree/13024db581b08fae11a0ca229497198b9b0534e7/live-examples/media/cc0-videos)；[FBX 测试](../checks/fbx_assets.py) 使用 [Kenney Animated Characters Retro](https://kenney.nl/assets/animated-characters-retro) 与 [Vuena](https://github.com/Vuena/free-low-poly-characters-cc0/tree/2c7dcbfcbbc7ebd977e2713c8effc4a635acd363)，上述素材为 CC0。 |
| GIS | [Natural Earth](https://www.naturalearthdata.com/about/terms-of-use/) 公共领域底图；[NOAA NCEI ETOPO 2022](https://doi.org/10.25921/fd45-gt74) 地形；[NYC Open Data](https://opendata.cityofnewyork.us/) 数据集编号及字段见 [矢量脚本](../checks/vector_sample.py)。[影像测试](../checks/imagery_service.py) 派生影像署名：Contains modified Copernicus Sentinel data 2023，见 [Sentinel 数据条款](https://ewds.climate.copernicus.eu/licences/ec-sentinel)。 |
