# 电缆结构组件库

## 当前实现

组件库已接入 Studio 型号工作区，采用独立的 SQLite 扩展表保存组件定义、装配修订和 CAD 工件索引，不修改既有型号库表结构。

- `cablesim_sdk/components.py`：版本化组件定义、实例、装配快照、来源/核验状态和规范化 SHA-256；`cablesim_sdk/__init__.py` 从 SDK 根包导出公共契约。
- `studio/host/component-library.ts`：组件目录、型号版本导入、不可变装配修订、CAD 生成和工件校验操作。
- `studio/shared/component-types.ts`：前后端组件契约；`studio/ui/types/components-tab.tsx`：型号工作区组件树、材料/尺寸/制造参数编辑、修订联动二维断面、三维 CAD 及逐层显隐。
- `studio/shared/geometry.ts`：二维断面支持实心圆与显式扇形导体及其平行层轮廓；对绞线、离散绕包、波纹等未实现轮廓明确拒绝，不以圆环包络冒充真实截面。
- `studio/shared/component-dxf.ts`：受限 DXF 导出。支持实心圆和显式扇形导体/层的圆弧与径向边界；绞线、螺旋带和波纹等未实现轮廓明确拒绝。

## 版本和来源

- 组件定义由稳定 `component_id` 与语义版本组成；相同版本禁止覆盖。
- 实例固定 `component_id + component_version + definition_digest`，并保存指向原始结构的稳定 `source_key`、SI 尺寸、制造参数、材料引用和来源；同一线芯/公共层允许存在多个相同语义角色的独立实例。
- 装配快照绑定型号 ID、型号版本、原型号内容 SHA-256 和线芯位置；尺寸、制造参数或材料变化只创建新的装配修订，不静默修改型号版本或既有修订。材料变化会注册新的材料化组件定义 ID，并保留旧定义。
- CAD 工件绑定装配 SHA-256 和插件 manifest SHA-256；读取时重新校验工件摘要。

## CAD 几何边界

Studio 复用 `cablesim.cable-geometry` 的 CadQuery/OpenCASCADE 实体和同源 STEP，不另造 CAD 内核。几何层按插件返回的 `source_target` 映射到稳定组件实例 UID，并写入 `component_regions`。不支持的构造必须拒绝，不用圆柱或名义包络冒充真实复杂几何。

当前严格限制：

- 支持：实心圆导体、圆绞导体（有单丝根数/丝径/节距）、显式扇形轮廓、连续同心层、显式填充、螺旋丝层、双带间隙绕包。
- 仅包络或未实现：紧压导体、分割导体、中空导体、波纹护套、搭盖绕包金属带、未指定构造的导体；组件 CAD 生成对这些结构拒绝。
- DXF 当前输出真实支持的圆形同心边界和显式扇形圆弧/径向边界；绞线、带绕包、波纹结构不导出 DXF。
- 二维 DXF 不是完整制造图，不包含填充线、尺寸公差、绞合细节或材料加工标注。

## Studio 操作

- `components.catalog`：读取角色目录和已注册组件定义。
- `components.assembly.import`：从型号的精确版本建立初始组件快照。
- `components.assembly.get`：读取该型号版本最新装配修订。
- `components.definition.register`：人工审阅后注册带材料、SI 尺寸、制造参数、来源、文件修订、页码/条款及核验状态的不可覆盖组件定义版本。
- `components.assembly.update`：以 expected SHA-256 乐观锁创建新修订，修改白名单 SI 尺寸、制造参数和材料引用；也可将同角色的已注册组件定义版本绑定到指定实例，绑定时校验定义摘要和目标型号材料可用性。
- `components.assembly.publish`：把可映射到原结构表的修订交给既有型号修订流程；成功后创建新的草稿型号版本和对应组件快照。材料变更、逐芯不一致和结构表未覆盖的制造参数明确拒绝发布。
- `components.geometry` / `components.geometry.get`：使用组件修订物化后的型号输入生成或读取绑定装配摘要的 CAD/STEP 工件。

## 尚未完成

- 独立材料数据库及跨型号材料包发布工作流；组件定义材料必须同时存在于目标型号材料表，才能绑定到该型号实例。
- 波纹护套真实参数化 BRep、中空导体、紧压/分割导体真实丝股模型。
- DXF 对复杂多芯布局、真实螺旋截面、填充线、尺寸公差和制造标注的支持。
- 只有结构表明确覆盖的字段可以从组件装配发布为产品型号新版本；波纹参数、成缆扭转、逐芯不同的结构和结构表未覆盖的制造参数暂不能发布。
- 原生 OCCT 实体有效性、STEP 往返和 Studio 前端集成测试尚未在本轮执行。
