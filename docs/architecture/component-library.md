# 电缆结构组件库契约

## 当前边界

本模块新增 `cablesim_sdk/components.py`，提供可复用组件定义、版本锁定实例、来源与核验状态，以及装配引用校验。它是组件库的领域契约与内存注册表，不是 CAD 求解器、持久化服务或 Studio 页面。现有 `cablesim.domain/1`、CAD 插件和型号库保持兼容，没有把尚未完成的组件实例化伪装成已经接通。

## 定义与实例

- 定义标识由稳定的 `component_id` 与语义版本 `version` 组成；相同 ID 的不同版本并存，禁止覆盖已注册版本。
- 实例保存 `component_id + component_version + definition_digest`，确保组件定义后续升级不会静默改变既有型号。
- 材料引用必须明确指向 `material/*`；尺寸使用 SI（m），不提供无来源的默认厚度、直径、密度或制造参数。
- 来源记录类型、文档修订、页码/条款与核验人；核验状态区分未核验、厂家数据、标准依据和工程师核验。
- 装配实例明确属于某个 core 或公共层；校验材料、芯线引用、角色唯一性、版本存在和定义摘要。

## 首批语义目录

`component_role_catalog()` 返回的是组件类型词汇表，不是可直接用于制造的零件数据。涵盖实心圆/扇形导体、导体屏蔽、绝缘、绝缘屏蔽、金属屏蔽、金属护套、填充、阻水、包带、内衬、隔离套、钢丝/钢带铠装和外护套。没有真实参数的角色不会被填入虚构尺寸或材料。

几何能力是显式声明：圆形实体、同心层、轮廓偏移、螺旋丝、螺旋带、双带、显式轮廓或未实现。特别是波纹护套、中空导体、分割导体内部细节等，仍由既有 CAD 插件的能力边界决定；本目录不会因注册了一个语义组件就声称能生成相应 BRep。

## Python API

```python
from cablesim_sdk.components import (
    CableComponentDefinition, ComponentRegistry, validate_component_assembly,
)

registry = ComponentRegistry([definition])
instance = registry.snapshot(
    definition.component_id, definition.version,
    instance_id="component-instance/core-1/conductor",
    target="core", core_id="core/1",
)
validated = validate_component_assembly(
    registry, [instance],
    material_ids={"material/cu"}, core_ids={"core/1"},
)
```

注册表当前是进程内对象。数据库持久化、Studio 操作/API、型号工作区装配 UI、截面/三维 CAD 的实例化映射、STEP/DXF 导出及插件封签集成，均需后续任务继续接通；不能把本次 SDK 契约当成这些闭环已完成。

## 轻量检查

`tests/test_component_catalog.py` 覆盖版本不可变性、摘要锁定、缺失版本、角色/几何声明、SI 尺寸与装配引用。按项目轻测试策略，不运行全仓 pytest、原生 OCCT 求解或 UI E2E；这些尚未在本提交中执行。
