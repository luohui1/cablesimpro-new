---
title: "Cable Studio 快速上手"
description: "从源码安装和启动 Cable Studio，选一个型号，辨认工作台与 Agent 两种模式。"
---

## 启动 Studio

需要 Python 3.11 或更新版本、Node.js 22.19 或更新版本，以及 Git。从仓库根目录准备 Python 依赖，再到 `studio/` 安装并构建界面：

```bash
python -m pip install -r backend/requirements.txt
cd studio
npm ci
npm run build
npm start
```

在同一台电脑的浏览器打开 `http://127.0.0.1:8200/`。Studio 默认只监听本机，首页进入型号库。停止程序用 Ctrl+C。

## 先打开一个已有型号

1. 在侧栏打开 **型号库**，搜索型号、厂家或执行标准。
2. 进入系列，选一个规格。先核对来源和版本，再看断面、分层尺寸和当前计算限制。
3. 开始编辑前，确定你要的是[型号与规格书](../types/)还是[载流量与计算书](../rating/)。已有规格是起点，不代表所有工况都可以计算。

工作台不依赖大模型。要使用 Agent，在侧栏切换模式，再按 [Agent 手册](../agent/)配置模型。

## 配置和数据在哪

| 设置 | 用途 |
| --- | --- |
| `CABLE_STUDIO_PORT` | 调整本机宿主端口，默认 `8200`。 |
| `CABLE_STUDIO_HOME` | 指定工程和型号库目录，默认是仓库下的 `.data/studio`。 |
| `CABLE_STUDIO_PYTHON` | 指定运行计算核心和插件的 Python，默认 `python`。 |

端口已被占用时先确认是否有另一个 Studio 实例；想更换端口时，启动和访问使用同一个值。更换工程目录后不要把空库误当资料丢失，先核对当前数据路径。

旧安装包及 `8100` 的启动方式见[旧版安装与部署](../../install/)。不要把两个启动入口或各自的数据目录混用。
