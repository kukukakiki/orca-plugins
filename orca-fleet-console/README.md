# Fleet Console

在 Orca 右侧栏集中查看跨项目的 Agent 会话。默认按「需处理 → 运行完未查 → 正在运行 → 最近已读」排列，也可以按项目分组。等待最久的请求排在前面；未查结果优先显示失败，再按完成时间倒序排列。点顶栏数字快筛，输入工作区、项目、Agent、标题或分支即时搜索。搜索词仅存在当前面板。

## 安装

使用 Orca ≥ 1.4.291，需支持 Host API 1.10 的 `agents.list({ workspaceId })`。在本目录运行：

```sh
orca plugin install . --json
```

首次提示 `approval_required` 时，先核对来源、文件与授权，再按 CLI 返回的命令使用本次 `--approve <fingerprint>`。插件读取工作区、项目和 Agent 状态，使用工作区写权限完成跳转，设置与存储仅限插件自身。不读取 Transcript、终端输出或工具调用，不启动或恢复 Agent。

打开右侧栏，手动选中 **Fleet Console**。与 `orca-activity-trace` 双装时，建议关闭后者的状态栏徽标：Fleet 用于找会话，Trace 用于查看单次执行的细节。两者无需互相授权。

## 操作

| 快捷键 | 功能 |
| --- | --- |
| `Mod+Alt+U` | 切换右侧栏；`sidebar.right.toggle` 不能指定插件标签页 |
| `Mod+Alt+N` | 跳转到下一条需处理会话，没有时跳到优先级最高的未查结果 |
| `Mod+Alt+Shift+N` | 只跳转未查结果 |
| 面板内 `/`、`↑` / `↓`、`Enter` | 聚焦搜索、移动焦点、打开会话 |

- 点击会话先定位终端，无法定位时打开对应工作区。只有跳转成功才会将未查结果标为已读；需处理项仍保留，直到状态变化或手动忽略。忽略不等于审批，也不会向 Agent 发送任何内容。
- 单条可点 ✓ 标为已查。未查桶头或命令面板的 `fleet-console.markAllRead` 可批量已查（无默认快捷键），60 秒内可撤销最近一次，重启后不能撤销。「全部已查」和「全部忽略」作用于整个对应状态，包含因行数限制未显示的记录。
- `autoReadOnFocus` 默认关闭。开启后仅在切入工作区、重新查询确认只有一个匹配的 Agent 且成功结束时自动已读。失败、未确认、等待输入和多 Agent 工作区都不会自动已读。
- `defaultView` 选择 `inbox` 或 `project`，`density` 选择 `compact` 或 `standard`。`showRecentCount` 默认 10，范围 0–50。启用 `hideIdleStatusBar` 后，没有需处理或未查项就隐藏徽标，即使仍有任务在运行。

## 同步与限制

冷启动先显示本地账本和工作区状态，再补齐各会话。同步期间跳转命令按已保存的账本顺序查找。重启后如果宿主只能确认已结束而未提供结果，显示「未确认」，不推断为成功。工作区已删除且无法跳转时可移除失效记录。

- 列表默认每桶最多 20 行，最近已读按设置限制；搜索只覆盖快照中已有的行。数据不全时面板会提示，可手动刷新。工作区或会话拉取不完整时不清理过期已读记录。
- 用户操作立即保存，状态事件最多按 1.2 秒间隔合并写入，异常退出可能丢失最近的事件。账本超过 220 KiB 时先裁剪最旧已读；仍然超限或存储异常时，面板提示持久化已暂停。本次运行仍保留待处理记录，重启前请先处理重要事项。

## 本地开发

Orca 直接加载 TypeScript，无需打包或安装运行时 npm 依赖。设计与验收规则见 [SPEC.md](SPEC.md)。在插件目录执行：

```sh
orca plugin types .
orca plugin validate . --json
orca plugin check . --json
orca plugin test . --json
npm exec --offline --package=typescript@5.8.3 -- tsc -p . --noEmit
```

最后一条要求 npm 已缓存 TypeScript 5.8.3。需要在桌面端联调时，使用 `orca plugin dev load . --json`，检查授权后按提示批准。开发目录会覆盖同 ID 的安装版本，文件更改后会自动重载。可用多工作区验证等待、成功和失败三类事件，再重启检查已读记录。`plugin check` 不等价于 HTML 面板实机验收。
