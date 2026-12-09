# CableSimPro 新版前端实施计划
2026-12-09 · 以独立开发副本为目标。原 CableSimPro 仓库不改。

## 本轮实际改造
以 shadcn 官方 [sidebar-07](https://ui.shadcn.com/blocks/sidebar) 为主模板，直接移植 Base Nova 的 Sidebar、Provider、Trigger、Inset、导航菜单和移动 Sheet。页头使用同一官方体系的 Breadcrumb / Button，继续复用工程自己的语义色。官方 Registry 文件来源及 MIT 许可见源码注释和 `licenses/shadcn-ui-MIT.txt`。不复制示例数据、用户菜单或模拟 KPI，不在应用里加载静态原型。
- 默认进入真实型号库，Agent 路由和历史工程地址仍独立有效。导航桌面可折叠，有键盘快捷键；窄屏使用抽屉。
- 载流量工作台的右侧有结论 / Agent 页签。Agent 页签读取真实工程修订及运行快照，进入 Agent 时仅预填一份可编辑的解释请求，不自动发送。后续才做服务端绑定的原地交办与批准，现阶段不宣称有此能力。
- 验收使用本地宿主和计算插件，不拿示例 HTML 当运行页面。构建命令：`cd studio && npm run build`；启动：`npm start`。

## 1. 我们要做的不是聊天套壳
让工程师在同一个工程里「选对象 → 看输入与来源 → 获得提案 → 审核修改 → 运行 → 复核和交付」，手动和 Agent 共同使用一套操作、快照和结果。Agent 是操作入口，不是另一套工程。首页能感知 Agent 是否可用：无模型或首次进入时建议从工作台开始；已保存位置的用户回到上次有效位置，深链接优先。顶栏保留 Agent / 工作台两种呈现，不在开屏让用户选模式或安装插件。

当前：[工作台互动原型](./workbench-agent.html) 仅使用示例状态。它演示右侧 Agent 留在工程中交办；接受只改示例输入并标记待重算，拒绝不写入。不会真的提交任务或导出。界面里的初始 918.6 A 来自同一 110 kV 品字形直埋、埋深 1 m 的本机实测；不是其他工况的承诺。

## 2. 哪些用模板，哪些必须自己写
| 部位 | 直接复用 | 不复制的部分 |
|---|---|---|
| 外壳 | 以现有 shadcn Base Nova、AppFrame、ModeSwitch 为底，取官方 sidebar-07 的折叠和 sidebar rail；dashboard-01 取页头、面包屑和表格框架 | 不装一整套后台，不引入业务 KPI、登录模块、第二套路由或第二套基础控件 |
| 专业区 | 复用现有 React / TanStack Router / Query、真实断面与绘制模块、工程/运行路由；现有 react-resizable-panels 做固定可调栏 | 不用数据看板替代断面，不用通用图表库画有物理比例的电缆 |
| 表格和图 | 基础表用现有 kit；运行列表真的需要筛选、固定列时再评估 TanStack Table v9；趋势用现有 Recharts，保留等价数值表和单位 | 无测量前不虚拟化小表；不先买 AG Grid Enterprise；不为三栏引入 Dockview |
| Agent | 使用既有 assistant-ui、pi 运行时、宿主批准与证据卡；卡片从宿主读取已保存结果 | 不引入第二套运行时、工具协议、卡片数值或自动批准开关 |

模板从独立目录拉取预览差异，只搬需要的 MIT 组件，保留原始许可证和归属并用项目颜色、间距、图标替换默认样式。现有 components.json 是 Base Nova，避免混入 Radix 变体。外部 shadcn-admin 可看布局，不带它的路由和认证。生产启动沿用白底、官方 Logo 与一条细线，不做固定延时或假百分比；工作台就绪即移除，错误给出恢复，不要求先进入 Agent。

## 3. 工作台分区与状态
- 左侧工程树：项目、型号、敷设工况、运行记录。树选择与画布选择是同一个对象 ID。
- 中间是可视区域：断面、当前结论、方法与依据、历史运行。1366×768 桌面首版左栏约 200–216 px，右栏约 320 px，中心约 800 px；更窄时可收起左栏，右栏用覆盖抽屉，不把工程图区挤扁。右栏「属性 / Agent」共享空间，别再加第四栏。
- 概念分离：当前输入、最新运行、历史快照都是不同对象。修改输入后标记「旧输入 / 待重算」，不能把旧数显示成当前；以运行 ID 打开历史版本。比较时先看单回路允许电流、ΔA、Δ%、限制相和温度余量，再看同单位同色标的图。几何兼容才同步视角。不以颜色替代文字状态。
- 工程按钮按状态显示：缺输入 → 明确提示和修复入口；计算中 → 能看任务状态；失败 → 保留输入及原因；完成 → 从已保存快照生成计算书。插件和方法按任务出现，只有需要比较方法时才给选择。

## 4. Agent 怎么融进来
读工程、说明、比较已保存结果可以直接进行。改参数、提交有成本的仿真、正式交付或发布，沿用宿主批准边界。拒绝不改数据；接受只提交批准过的固定提案，等待宿主回执才显示成功。调用携带结构化 projectId、expectedRevision、runId 和选中对象，服务端验证；切换工程不静默重绑，手动修改后旧提案应失效。卡片保留方法、版本、单位、适用范围、来源和精确历史链接，数值不让模型自己算。收起和全屏展开应复用同一个会话，不复制线程和状态。

迁移热点：现有 studio/ui/agent/runtime.ts 新会话会跳转 /chat/<id>。先抽出可共用的对话内容并区分 dock/full 两种导航，dock 只更新会话引用；保留现有 /p/<工程>?run=<运行> 和卡片链接。随后扩展宿主路由的绑定校验，最后联通 Agent 和画布的引用跳转。不一次重写旧 frontend、studio 和计算插件。

## 5. 开发顺序与验收
| 阶段 | 工作 | 验收 |
|---|---|---|
| P0，基线 | 隔离新仓库，合入载流量 5 个补丁；白底开屏与原型 | 原仓库不写入；试跑 110 kV、1 m 算例及导出；首屏 ready 后立即消失；失败/少动模式可用 |
| P1，壳与手动链路 | 采用上面两个官方开源 block 改 AppFrame；三区可折叠；把项目、断面、结果和运行放在同一屏 | 无模型配置时能独立新建、校核、复核、导出；1366×768 与 1920×1080 无整体横向滚动，主动作一直可达；键盘可操作分栏、切换和恢复 |
| P2，Agent 停靠与权限 | 复用 Agent 内容和卡片，加上下文锁定、批准、失效及回执 | 同会话 dock/full 不丢历史；切 A→B 后提案绝不落到 B；拒绝、重复点击、网络丢回执、重启、手动改参均覆盖；工程数值不由 LLM 重算；918.6 A 同一快照在工作台、卡片与计算书一致 |
| P3，比较与发布 | 保存基线/变体对比，方法证据与可复制的复算教程 | 土壤热阻率改变后从旧输入切到新运行；统一单位和色标；不兼容模型明示；保留运行 ID 并可重现。再据实评估多窗口、更多插件、超算端到端 |

先交付 P1+P2 的一条完整工程链，再扩功能；不以模板页数作为进度。Agent 真模型与超算暂未验证，后续用独立测试配置和得到批准的算例测试。

## 参考（分工调研）
- 组件与模板：[shadcn Blocks](https://ui.shadcn.com/blocks)、[Base UI Resizable](https://ui.shadcn.com/docs/components/base/resizable)、[TanStack Table 与 React Compiler](https://tanstack.com/table/latest/docs/framework/react/guide/react-compiler)。
- 工程工作台：[COMSOL Desktop](https://doc.comsol.com/6.4/doc/com.comsol.help.comsol/comsol_ref_environment.18.05.html)、[ParaView 属性](https://docs.paraview.org/en/latest/ReferenceManual/propertiesPanel.html)、[Ansys 工况快照](https://ansyshelp.ansys.com/public/Views/Secured/corp/v251/en/wb2_help/wb2h_designpoints.html)、[Autodesk Fusion 结果比较](https://help.autodesk.com/cloudhelp/ENU/Fusion-Simulate/files/SIM-COMPARE-RESULTS-CONCEPT.htm)、[W3C 分栏键盘交互](https://www.w3.org/WAI/ARIA/apg/patterns/windowsplitter/)。
- Agent：[assistant-ui 工具卡](https://www.assistant-ui.com/docs/tools/tool-ui)、[批准](https://www.assistant-ui.com/docs/tools/tool-approvals)、[VS Code 审阅](https://code.visualstudio.com/docs/agents/run/review-code-edits)、[Cable Studio 既有架构](https://github.com/luohui1/CableSimPro/blob/fusion/studio/README.md)。
