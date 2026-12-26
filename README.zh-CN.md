<div align="center">

# orca-plugins

**Orca 桌面端 Agent 插件集 —— 实时活动追踪 + 跨项目会话收件箱。**

[English](README.md) · [简体中文](README.zh-CN.md)

<br>

![Orca](https://img.shields.io/badge/Orca-%3E%3D1.4.259-6E56CF)
![License](https://img.shields.io/badge/license-MIT-green)
![TypeScript](https://img.shields.io/badge/TypeScript-5.8.3-3178C6?logo=typescript&logoColor=white)
![Runtime deps](https://img.shields.io/badge/npm%20runtime%20deps-none-brightgreen)

</div>

---

## 目录

- [插件](#插件)
- [快速开始](#快速开始)
- [双插件配合](#双插件配合)
- [本地开发](#本地开发)
- [权限与隐私](#权限与隐私)
- [许可](#许可)

## 插件

| 插件 | 版本 | 最低 Orca | 一句话说明 |
| --- | --- | --- | --- |
| [<img src="assets/activity.svg" width="18" alt=""> Vivid Activity Trace](orca-activity-trace/) | 1.0.0 | 1.4.259 | 右侧栏实时查看 Agent 活动：步骤折叠、变更摘要、审批与等待指示 |
| [<img src="assets/layers.svg" width="18" alt=""> Fleet Console](orca-fleet-console/) | 0.1.0 | 1.4.291 | 跨项目会话收件箱：需处理、运行完未查、正在运行、最近已读 |

Orca 直接加载 TypeScript 源码：无需构建、无 npm 运行时依赖、无网络与外部资源。

### Vivid Activity Trace

在右侧栏实时查看 Agent 正在做什么。

- **实时步骤**：当前（或全部）工作区的命令、路径、Diff、思考片段、结果和错误，早前步骤自动折叠。
- **变更摘要**：每步只统计确认成功的行变化；残缺补丁和过大 Diff 标为未计行数。
- **审批与等待指示**：`blocked` / `waiting` 表示等待人工操作，不代表已批准。
- **本机 Transcript 补全**：可补齐本机 Antigravity、Claude Code、Codex、Pi 会话（`transcripts` 设置可关；不读远端日志）。
- `Mod+Alt+V` 切换右侧栏；`activity-trace.demo` 查看合成数据，`activity-trace.scope` 切换工作区范围，`activity-trace.reset` 清空历史。

→ 完整说明：[orca-activity-trace/README.md](orca-activity-trace/README.md)

### Fleet Console

一个收件箱，管理所有项目的 Agent 会话。

- **优先级收件箱**：需处理 → 运行完未查 → 正在运行 → 最近已读；等待最久的排最前，未查桶中失败优先于旧成功。
- **快速分诊**：点顶栏数字快筛，输入工作区、项目、Agent、标题或分支即时搜索。
- **直达会话**：`Mod+Alt+N` 跳下一条需处理，`Mod+Alt+Shift+N` 跳下一条未查结果；点击会话定位终端，无法定位则打开对应工作区。
- **已查跟踪**：单条 ✓ 已查、批量全部已查（60 秒内可撤销），可选切入工作区时对已确认的单 Agent 会话自动已查。
- 不读取 Transcript、终端输出或工具调用，不启动或恢复 Agent。

→ 完整说明：[orca-fleet-console/README.md](orca-fleet-console/README.md) · 设计与验收规则：[SPEC.md](orca-fleet-console/SPEC.md)

## 快速开始

在插件目录执行：

```sh
orca plugin install . --json
```

首次提示 `approval_required` 时，先核对来源、文件与授权能力，再按 CLI 返回的 `--approve <fingerprint>` 命令批准一次。打开右侧栏选中插件标签页（Activity Trace 为 `Mod+Alt+V`，Fleet Console 为 `Mod+Alt+U`）。

## 双插件配合

两者互不依赖，可同时安装。双装时建议关闭 Activity Trace 的状态栏徽标：**Fleet 找会话，Trace 看单次执行细节。** 两者无需互相授权。

## 本地开发

Orca 直接加载 TypeScript，无需打包、无运行时 npm 依赖。在插件目录执行：

```sh
orca plugin types .
orca plugin validate . --json
orca plugin check . --json
orca plugin test . --json
npm exec --offline --package=typescript@5.8.3 -- tsc -p . --noEmit
```

最后一条要求 npm 已缓存 TypeScript 5.8.3。`plugin check` 不挂载 HTML 面板，UI 改动需用 `orca plugin dev load . --json`（或 `orca plugin dev watch .`）在桌面端实机验收。

## 权限与隐私

两个插件均以 `trusted-worker` 运行，只申请 `agent:read`、`workspace:read/write`、`storage:own`、`settings:own`。Activity Trace 可选读取本机 Transcript（`transcripts` 设置可关闭）；Fleet Console 完全不读取 Transcript、终端输出或工具调用。工作区写权限仅用于定位终端 / 打开工作区。细节见各插件 README。

## 许可

MIT，见 [LICENSE](LICENSE)。第三方来源与归属（Vivid Activity、Pitwall、paseo-chat-polish、Lucide）见 [NOTICE](orca-activity-trace/NOTICE)。
