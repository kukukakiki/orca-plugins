# Fleet Console — Orca 控制台插件设计文档（SPEC · v1 冻结稿）

> **状态**：v1 冻结稿（已结合 `orca-activity-trace` 源码、Orca Host API 1.10 / Orca 1.4.322 校验实现、开源社区 AI 控制台范式，并完成多轮外部架构评审修订）
> **目标目录**：`orca-fleet-console/`
> **Manifest ID**：`fleet-console`
> **显示名称**：`Fleet Console`（面板标签：`Fleet Console`）

---

## 1. 产品概述与目标

### 1.1 核心痛点
在 Orca 中并行运行多个项目、工作区（Worktree / Folder）与多种 Coding Agent（Claude Code、Codex、Pi、Antigravity 等）时，开发者面临：
1. **全局态势不清**：当前哪些工作区/会话正在运行，跑了多久、在做什么任务？
2. **完成态与阻塞态漏看**：后台 Agent 跑完（成功或失败）或卡在等待权限审批，因人在其他工作区或切出窗口而被忽略。
3. **跳转成本高**：发现待看会话后需要手动找工作区和终端/聊天面板。

### 1.2 核心目标（v1）
- **正在运行视图**：集中展示所有活跃运行中的 Agent 会话、项目/工作区、分支、Agent 类型、任务标题与实时耗时。
- **需处理 & 运行完未查收件箱**：精准捕获「等待审批/用户输入」和「已结束尚未查看」的会话，诚实区分 `success`、`failure` 与 `unconfirmed`，杜绝漏看与假已读。
- **一键跳转会话**：点击卡片直接跳转到对应终端或工作区（`terminal.focus` → 失败/缺失自动降级 `workspace.open`）。
- **轻量常驻与键盘优先**：1 个状态栏徽章 + 快捷键（切换右侧栏、跳下一个需处理/未查、跳下一个未查）+ 命令面板操作。

### 1.3 明确的非目标（v1 Non-Goals）
- 不做单会话步骤级追踪（工具调用、Diff、Thinking、命令输出）——那是 `orca-activity-trace` 的职责。
- 不读本地 Transcript JSONL、不挂 Tool Hooks、不申请 `history:read` / `agent:launch` / `terminal:read` / `notifications:show`。
- 绝不自动调用 `agent.resume` / `agent.launch` / `terminal.create`。
- 不做 delta 增量同步、不做虚拟滚动、不做宽屏双栏、不做 `sidebarCards` 适配层（仅保留低成本架构接口位）。

---

## 2. 与 `orca-activity-trace` 的边界与协同

| 维度 | `orca-activity-trace`（已有 · 显微镜） | `orca-fleet-console`（新建 · 指挥塔） |
| --- | --- | --- |
| **核心问题** | 当前 Agent **正在执行什么步骤** | **全舰队谁在跑 / 谁等我 / 谁跑完我还没看** |
| **数据源** | Tool Hooks + Transcript JSONL + 状态事件 | 仅 Host API（`project.list` / `workspace.list` / `agents.list` / 事件） |
| **跳转能力** | `terminal.focus`（仅终端） | `terminal.focus` → 降级 `workspace.open`（覆盖无终端结构化 Chat） |
| **状态栏** | `Trace ▶ n ◇ n`（双装时建议在设置中关闭） | 唯一全局注意力徽标：`◆ n 需处理 · n 未查` |
| **快捷键** | `Mod+Alt+V` | `Mod+Alt+U` / `Mod+Alt+N` / `Mod+Alt+Shift+N` |

- Orca 无跨插件 API，两插件通过 Host 事件隐式协同、职责互补。
- 零构建、零运行时 npm 依赖，由 Orca 直接转译运行 `src/worker/index.ts` 与 `src/panel/main.ts`，视觉沿用 `--orca-*` 主题变量与 12px 紧凑密度体系。

---

## 3. 信息架构、布局与交互规范

### 3.1 视图与分桶
- **状态桶视图（Inbox，默认）**：4 个固定桶，按注意力优先级排序：
  1. **需处理（`needs_you`，琥珀色）**：`blocked` / `waiting` / `permission`，按 `stateStartedAt` **升序**（等最久排最前）；支持单条「忽略（Dismiss）」与桶头「全部忽略」，避免暂时不想管的项永久占顶。
  2. **运行完未查（`finished_unseen`，红/绿/灰）**：按 **失败优先 → 完成时间倒序（最新在前）** 排列；提供单条 `✓` 消红与桶头 `全部已查`（支持 60s 内撤销）。
  3. **正在运行（`running`，蓝色脉冲）**：按最近活跃时间倒序，实时 `tabular-nums` 耗时 tick。
  4. **最近已读（`acknowledged`，默认折叠）**：展示最近 `showRecentCount` 条（默认 10），支持点击重新跳回。
- **按项目分组视图（By-project）**：按项目名（无项目归入「未分组」）扁平分组，无深层树缩进，组内按 `needs_you → finished_unseen(failure→other) → running → acknowledged` 排序。
- **隐藏项目（`project.hidden`）**：所属工作区若有活跃/未查条目仍展示，但在同桶内降权排后并标 `隐藏` 轻标签，不静默丢弃。

### 3.2 单栏响应式密度（不切双栏）
v1 统一采用**单栏布局**（避免 4 桶高度不均导致双栏留白与阅读顺序断裂），用 CSS `@container` 按宽度动态调节信息密度：
- **`< 335px`（极窄侧栏）**：隐藏项目前缀与分支名，保留工作区名、Agent 标签、状态原因、时长与快捷操作按钮。
- **`335px – 480px`（标准侧栏）**：紧凑双行卡片（第一行：状态指示 + 项目前缀/工作区名 + Agent + 远程/当前标记 + 时长 + 操作按钮；第二行：原因/任务标题 + 分支）。
- **`> 480px`（拉宽侧栏）**：放宽截断宽度，把项目、工作区、任务标题与分支更舒展地铺开，不切双栏。

### 3.3 面板 DOM 结构分离（P0-2 强制要求）
面板严禁在收到快照后整树 `root.innerHTML = ...` 重建，否则高频更新会打断搜索框输入与中文 IME 组合态：
- **常驻壳层（仅初始化创建一次）**：顶栏 KPI 快筛胶囊 + 本地搜索输入框 + 视图切换（状态桶 / 按项目）+ 同步状态/撤销通知条。
- **可替换列表容器（`#fleet-list`）**：仅在 `viewHash` 变更或本地搜索词变更时重绘；哈希未变时仅更新顶栏 KPI 计数与相对时间文本节点。
- **搜索词归属**：持久化视图状态（`groupBy`、`collapsed`、状态快筛）由 Worker 持有并通过 `console.setView` 同步；**实时搜索词保留在面板本地内存中直接过滤快照**，实现 0ms 响应且彻底避免与快照推送或 IME 冲突。

### 3.4 卡片信息密度与颜色语义
- **颜色只编码状态**：琥珀=`needs_you`、红=`failure`、蓝=`running`、绿=`success`、灰=`unconfirmed`/`acknowledged`。Agent 名使用等宽文字标签，不用多色。
- **标题去重（在 `core/` 计算，不在 Panel 写业务判断）**：当 `projectName === workspaceName` 时省略项目前缀；当 `title === workspaceName` 时省略重复标题，回退展示 `taskTitle` 或状态原因。
- **焦点工作区视觉提示**：当前聚焦的工作区在卡片上显示柔和的「当前」标记，仅作视觉线索，不作状态迁移条件。
- **绝对不展示**：Token 数、`messageCount`、Diffstat、完整 Prompt、Transcript 内容、`terminalCount`。

### 3.5 状态栏与快捷键
- **状态栏（1 个 item，text ≤ 64 字符）**：直接读 `snapshot.counts`：
  - `needsYou > 0` 或 `unread > 0`：`◆ {needsYou} 需处理 · {unread} 未查`（任一为 0 时省略对应段；`tone`：`needsYou > 0` → `warning`，`unreadFailure > 0` → `danger`，仅未查 → `accent`）。
  - 无待看项且 `running > 0`：`● {running} 运行中`（`tone: "neutral"`；若设置 `hideIdleStatusBar: true` 则隐藏）。
  - 全为 0 且 `hideIdleStatusBar: true` 时隐藏，否则显示 `Fleet`（`tone: "neutral"`）。
- **快捷键与命令**（所有 `keybinding.when` 与对应 `command.when` 严格一致，均为 `"global"`）：
  - `fleet-console.toggle`（`Mod+Alt+U`，`action: "sidebar.right.toggle"`）：切换右侧栏显示（README 如实说明：Orca 暂无精确聚焦指定插件 tab 的内置 action）。
  - `fleet-console.jumpNext`（`Mod+Alt+N`）：按优先级跳转下一个「需处理 → 失败未查 → 成功/未确认未查」。
  - `fleet-console.jumpNextUnread`（`Mod+Alt+Shift+N`）：专门跳转下一个「运行完未查」。
  - `fleet-console.markAllRead`（**不绑定快捷键**，因 `Mod+Alt+Shift+A` 与 macOS 内置 Floating Workspace 冲突；仅通过命令面板与桶头按钮触发）。
- **通知**：v1 不包含桌面通知，不申请 `notifications:show`。

---

## 4. 核心状态机：注意力账本（Attention Ledger）

### 4.1 真源边界与主键设计
- **唯一真源**：Worker 侧持久化的 `Ledger`，不直接镜像 `workspace.status.unread`（后者无会话粒度、无 `outcome`）。
- **规范工作区 ID**：始终以 `workspace.list` 的 `id`（事件里的 `workspaceListId`）为规范 `workspaceListId`；事件的 `workspaceId` 仅作为别名表映射。
- **条目主键（`entryKey`）优先级**：
  1. `s:{sessionId}`
  2. `t:{terminalId}`
  3. `p:{paneKey}`
  4. `w:{workspaceListId}`（仅用于冷启动或无具体会话时的工作区级兜底，必带 `reason: 'unread' | 'permission'`）

### 4.2 `w:` 兜底条目的晋升与去重规则（P0-3 强制要求）
- 只要某工作区收到任意会话级事件（`agent.status.changed`）或 `agents.list` 返回 ≥ 1 个 Agent：
  - 若仅有 1 个会话级条目：将 `w:{workspaceListId}` 的 `state`、`outcome`、`finishedAt`、`firstSeenAt` 迁移（晋升）至该会话级条目（实时状态优先覆盖），随后**立即删除 `w:{workspaceListId}`**。
  - 若 `agents.list` 返回多个 Agent：为各 Agent 建立会话级条目（实时状态为准，`done` 且无原记录时 `outcome = 'unconfirmed'`），随后**删除 `w:{workspaceListId}`**。
- **投影期双保险**：`project()` 中若某 `workspaceListId` 已存在 ≥ 1 条会话级条目，一律屏蔽其 `w:` 条目，杜绝幽灵双卡片。
- Host 的 `workspace.status.unread` 变为 `false` 时，**不得**清除账本中已有的会话级 `finished_unseen`。

### 4.3 状态流转规则（P0-1 / P1-4 / P1-5 / P1-6 / P1-10）

| 触发事件 | 条件 | 状态变更 |
| --- | --- | --- |
| `agent.status.changed` → `working` | 原为 `finished_unseen` | 转 `running`，将旧 `{ outcome, finishedAt }` 暂存到 `priorUnseen`（防止自动续跑/排队任务吞掉未看结果）；更新 `stateStartedAt` |
| `agent.status.changed` → `working` | 其他状态 | 转 `running`，清除 `needs_you` |
| `agent.status.changed` → `blocked` / `waiting` | 任意 | 转 `needs_you`，记录 `stateStartedAt` |
| `workspace.list` 的 `status.state === "permission"` | 工作区无更细的 `needs_you` 会话 | 兜底记为 `w:{workspaceListId}`（`state: 'needs_you'`, `reason: 'permission'`） |
| `agent.status.changed` → `done` | `mainAgent.outcome ∈ { cancellation, superseded, interruption }` | 若条目带有 `priorUnseen` → **恢复为 `finished_unseen` 并还原 `priorUnseen`**；否则置为 `acknowledged`（不产生新未查） |
| `agent.status.changed` → `done` | `mainAgent.outcome ∈ { success, failure, unconfirmed, 缺失 }` | **一律进入 `finished_unseen`**（永不因工作区在焦点而跳过！）；保存 `outcome`（缺失记 `'unconfirmed'`）、`finishedAt` 并清空 `priorUnseen` |
| 显式跳转成功（`console.jump`） | `terminal.focus` 或降级 `workspace.open` 成功 | 原为 `finished_unseen` → `acknowledged`（`readBy: 'user'`，**立即落盘**）；原为 `needs_you` → **保持 `needs_you`** |
| 显式跳转失败 | 两步均失败 | **绝不消红**，返回错误原因供面板提示 |
| `workspace.changed`（焦点切入工作区） | `settings.autoReadOnFocus === true`（**默认 `false`**）且 `outcome === 'success'` 且事件后新鲜拉取的 `agents.list` 确认 `length === 1` | 将该单 Agent 的 `finished_unseen` 消红为 `acknowledged`（`readBy: 'focus'`）；`failure`/`unconfirmed`/多 Agent/拉取失败/超时一律不消；`needs_you` 永不自动消 |
| 手动 `✓`（`console.markRead`） | `finished_unseen` | 转 `acknowledged`（`readBy: 'user'`，**立即落盘**） |
| 手动忽略（`console.dismiss`） | `needs_you` 或 `finished_unseen` | 转 `acknowledged`（`readBy: 'user'`，**立即落盘**），支持 `dismissAllNeeds` 桶头批量忽略 |
| 全部已查（`console.markAllRead`） | 仅针对 `finished_unseen`（不动 `needs_you`） | 全部转 `acknowledged` 并**立即落盘**；内存记录单层撤销快照 `{ items: [{ key, finishedAt }], expiresAt: now + 60_000 }` |
| 撤销全部已查（`console.undoMarkAll`） | 60s 内且快照有效 | **仅回滚仍满足 `state === 'acknowledged' && finishedAt === snap.finishedAt` 的条目**，绝不覆盖撤销期间新到达的 `working`/`done` |
| `workspace.removed` | 任意 | 移除该工作区下全部条目 |

### 4.4 持久化、容量守恒与两阶段冷启动（P0-4 / P1-8）
- **真源与缓存分离（两把 Storage Key + 值内版本号）**：
  - `ledger`（真源，**零展示字符串**）：`{ v: 1, lastCheckpointAt: number, entries: PersistedLedgerEntry[], view: PersistedViewPrefs }`。只存 `needs_you`、`finished_unseen` 以及显式已读记录（`acknowledgedAt` / `readBy`），保证重启后手动消红的项不会重新变未读。
  - `ledger.recent`（纯派生缓存，可丢弃）：最近已读展示 LRU（最多 100 条轻元数据，不含长文本）。
  - 读时通过纯函数 `migrateLedger(raw)` 迁移并**忽略未知字段**（前向兼容）；写时仅写当前 schema 字段（后向兼容）。
- **256 KiB 写入前体积守卫**：
  - 用户显式操作（`markRead` / `markAllRead` / `dismiss` / `jump` 消红）**立即落盘**；高频事件变更走 1200ms 节流，并在 `deactivate()` 刷盘。
  - 写入前测 UTF-8 字节数（目标上限 220 KiB 安全水位）：超限时依次裁剪最旧 `acknowledged` 条目 → **绝不裁剪 `needs_you` 和 `finished_unseen`**；若仍超限则置 `storageDegraded: true` 停止写入并提示，绝不静默抛错。
- **两阶段冷启动水合**：
  1. **阶段一（秒出首屏）**：并行读 `ledger`、`settings`、`project.list()`、`workspace.list({ includeStatus: true })`、`workspace.readContext()`。立即按 `workspace.status` + 持久化账本发布首屏快照（标记 `partial: true`）。
  2. **阶段二（优先级补齐 `agents.list`）**：并发度 4 按优先级拉取：账本已有条目工作区 → `status.state ∈ { working, permission, done }` 或 `status.unread === true` 的工作区 → 其余有终端工作区。完成后发布 `partial: false` 完整快照。
  3. **对账合并**：
     - 实时 `working` / `blocked` / `waiting` 覆盖账本。
     - 账本为 `running`、重启后已 `done` 或消失 → 转为 `finished_unseen` + `outcome = 'unconfirmed'`。
     - 账本已有 `acknowledged`（且 `finishedAt` 未落后于新活动）→ **保持已读**，不复活未读。
     - `workspace.status.unread === true` 且账本无该工作区未查/已读覆盖 → 补建 `w:{workspaceListId}`（`finished_unseen`, `unconfirmed`, `reason: 'unread'`）。
  4. **截断禁剪枝**：当 `workspace.list` 返回 `truncated: true` / `statusTruncated: true` 或拉取失败时，**禁止执行 7 天过期剪枝**，并在快照中设置 `truncated: true` 展示提醒条。

---

## 5. 点击跳转降级链路（P1-11）

```text
console.jump(entryKey)
  ├─ 1. 条目存在 terminalId：尝试 host.call('terminal.focus', { terminalId })
  │     ├─ { focused: true }  → 跳转成功（finished_unseen 消红并立即落盘），返回 { ok: true, method: 'terminal' }
  │     └─ 抛错 或 { focused: false } → 不报错，继续降级到步骤 2！
  ├─ 2. 尝试 host.call('workspace.open', { workspaceId: workspaceListId })（需工作区仍存在）
  │     ├─ { opened: true }   → 跳转成功（finished_unseen 消红并立即落盘）；
  │     │                        若来自步骤 1 降级，返回 { ok: true, method: 'workspace', fallback: true }（轻量提示“已切到工作区”）
  │     └─ 抛错               → 严禁消红，返回 { ok: false, reason: 'open_failed' }
  └─ 3. 工作区已删除 / 无有效 workspaceListId
        └─ 严禁消红，返回 { ok: false, reason: 'workspace_missing' }，面板行内提供「移除」按钮
```

- `jumpNext` 在 `partial: true` 冷启动期间直接按已持久化账本顺序尝试跳转（若账本为空则返回提示「正在同步工作区…」），绝不静默无反应。

---

## 6. 核心数据模型与扩展性预留

### 6.1 `src/core/model.ts`（预留 `kind`、`groupBy`、`children`、`flags`）

```ts
export type AttentionState = 'needs_you' | 'running' | 'finished_unseen' | 'acknowledged'
export type Outcome = 'success' | 'failure' | 'unconfirmed'
export type ReadBy = 'user' | 'focus' | 'auto'
export type GroupBy = 'session' | 'workspace' | 'project' // v1 实现 session & project；v1.5 启用 workspace 多 pane 展开
export type EntryKind = 'agent' // v2 扩展 'history' | 'automation'

export interface LedgerEntry {
  key: string
  kind: EntryKind
  workspaceListId: string
  sessionId?: string
  terminalId?: string
  paneKey?: string
  state: AttentionState
  outcome?: Outcome
  firstSeenAt: number
  stateStartedAt?: number
  finishedAt?: number
  acknowledgedAt?: number
  readBy?: ReadBy
  priorUnseen?: { outcome: Outcome; finishedAt: number }
  reason?: 'unread' | 'permission' // 仅 w: 条目使用
  flags?: { pinned?: boolean; muted?: boolean } // v2 预留：mute=投影过滤，pin=排序加权
}

export interface ViewSpec {
  groupBy: GroupBy
  bucketBy: 'attention'
  filterState: 'all' | 'needs_you' | 'running' | 'finished_unseen'
  collapsed: string[]
}

export interface ProjectedRow {
  key: string
  kind: EntryKind
  bucket: AttentionState
  workspaceListId: string
  workspaceName: string
  projectName: string | null // 已在 core/ 做过与 workspaceName 的去重
  branch: string | null
  agent: string | null
  title: string | null       // 已在 core/ 做过与 workspaceName 的去重
  state: AttentionState
  outcome?: Outcome
  reasonText: string         // 已按 locale 格式化
  sinceAt: number            // 运行中=stateStartedAt，完成=finishedAt，兜底=firstSeenAt
  isFocusedWorkspace: boolean
  isRemote: boolean
  isHiddenProject: boolean
  canJumpTerminal: boolean
  canJumpWorkspace: boolean
  children?: ProjectedRow[]  // v1.5 多 pane 二级展开预留
}

export interface ConsoleCounts {
  total: number
  needsYou: number
  unread: number
  unreadFailure: number
  running: number
  recent: number
}

export interface ConsoleSnapshot {
  epoch: string
  revision: number
  generatedAt: number
  partial: boolean
  hydratedWorkspaces: number
  totalWorkspaces: number
  truncated: boolean
  rowsTruncated: boolean
  storageDegraded: boolean
  canUndoMarkAll: boolean
  counts: ConsoleCounts
  view: ViewSpec
  viewHash: string
  buckets: { id: string; title: string; state?: AttentionState; count: number; totalCount: number; items: ProjectedRow[] }[]
}
```

### 6.2 纯函数投影边界（`src/core/project.ts`）
```ts
export function project(
  entries: readonly LedgerEntry[],
  view: ViewSpec,
  directory: DirectorySnapshot,
  opts: { locale: string; focusedWorkspaceId: string | null; maxPerBucket: number; maxRecent: number }
): Omit<ConsoleSnapshot, 'epoch' | 'revision' | 'generatedAt' | 'partial' | 'hydratedWorkspaces' | 'totalWorkspaces' | 'truncated' | 'storageDegraded' | 'canUndoMarkAll'>
```
- 所有业务判断（排序、失败优先、标题去重、隐藏项目降权、每桶行数上限截断、`viewHash` 计算、`counts` 汇总）100% 落在 `src/core/project.ts`；Panel 仅负责 DOM 渲染与本地搜索词过滤。

### 6.3 通信协议（`src/protocol.ts`）

```ts
export type JumpResult =
  | { ok: true; method: 'terminal' | 'workspace'; fallback?: boolean; markedRead: boolean }
  | { ok: false; reason: 'not_found' | 'workspace_missing' | 'open_failed' | 'syncing' }

declare module 'orca' {
  interface PluginRequests {
    'console.sync': { input?: { revision?: number }; output: ConsoleSnapshot }
    'console.setView': { input: Partial<ViewSpec>; output: ConsoleSnapshot }
    'console.jump': { input: { key: string }; output: JumpResult }
    'console.markRead': { input: { key: string }; output: { ok: boolean } }
    'console.markAllRead': { input?: undefined; output: { count: number; undoable: boolean } }
    'console.undoMarkAll': { input?: undefined; output: { restored: number } }
    'console.dismiss': { input: { key: string }; output: { ok: boolean } }
    'console.dismissAllNeeds': { input?: undefined; output: { count: number } }
    'console.remove': { input: { key: string }; output: { ok: boolean } }
    'console.refresh': { input?: undefined; output: { ok: boolean } }
  }
  interface PluginPanelEvents {
    'console.update': ConsoleSnapshot
    'console.invalidate': { epoch: string; revision: number; counts: ConsoleCounts }
  }
}
```
- **推送节流与体积保护**：Worker 侧 150ms 合并推送（远低于 200 次/10s 上限）；发送前测 JSON 体积，若超过 200 KiB 自动降级发送 `console.invalidate`（仅带 `epoch` / `revision` / `counts`）由面板按需 `console.sync`。

---

## 7. Manifest 冻结规范（`orca-fleet-console/orca-plugin.json`）

```json
{
  "manifestVersion": 2,
  "id": "fleet-console",
  "name": "Fleet Console",
  "version": "0.1.0",
  "description": "Mission control inbox for running, needs-attention, and finished-unread agent sessions across all workspaces.",
  "license": "MIT",
  "engines": { "orca": ">=1.4.291" },
  "execution": "trusted-worker",
  "pluginApi": 1,
  "main": "src/worker/index.ts",
  "capabilities": [
    { "kind": "workspace:read" },
    { "kind": "workspace:write" },
    { "kind": "agent:read" },
    { "kind": "storage:own" },
    { "kind": "settings:own" }
  ],
  "contributes": {
    "panels": [
      {
        "id": "fleet-console",
        "title": "Fleet Console",
        "icon": "layers",
        "entry": "src/panel/main.ts",
        "ui": "html",
        "whenHidden": "keep"
      }
    ],
    "events": [
      { "on": "agent.status.changed" },
      { "on": "workspace.changed" },
      { "on": "workspace.created" },
      { "on": "workspace.removed" }
    ],
    "commands": [
      { "id": "fleet-console.toggle", "title": "Fleet Console: Toggle right sidebar", "action": "sidebar.right.toggle", "when": "global" },
      { "id": "fleet-console.jumpNext", "title": "Fleet Console: Jump to next needing attention", "when": "global" },
      { "id": "fleet-console.jumpNextUnread", "title": "Fleet Console: Jump to next unread finished session", "when": "global" },
      { "id": "fleet-console.markAllRead", "title": "Fleet Console: Mark all finished sessions as read", "when": "global" }
    ],
    "keybindings": [
      { "key": "Mod+Alt+U", "command": "fleet-console.toggle", "when": "global" },
      { "key": "Mod+Alt+N", "command": "fleet-console.jumpNext", "when": "global" },
      { "key": "Mod+Alt+Shift+N", "command": "fleet-console.jumpNextUnread", "when": "global" }
    ],
    "statusBarItems": [
      {
        "id": "fleet-console",
        "text": "Fleet",
        "icon": "layers",
        "tooltip": "Toggle right sidebar (Fleet Console)",
        "command": "fleet-console.toggle"
      }
    ],
    "settings": [
      { "key": "defaultView", "title": "Default view", "type": "string", "default": "inbox", "enum": ["inbox", "project"] },
      { "key": "autoReadOnFocus", "title": "Auto-mark successful single-agent workspace read on focus", "type": "boolean", "default": false },
      { "key": "hideIdleStatusBar", "title": "Hide status bar badge when nothing needs attention", "type": "boolean", "default": false },
      { "key": "showRecentCount", "title": "Max recent read items", "type": "integer", "default": 10, "minimum": 0, "maximum": 50 },
      { "key": "density", "title": "Row density", "type": "string", "default": "compact", "enum": ["compact", "standard"] }
    ]
  }
}
```

---

## 8. 目录结构与验收门禁

```text
orca-fleet-console/
├── SPEC.md
├── README.md
├── orca-plugin.json
├── tsconfig.json               # extends ./.orca/types/tsconfig.json
└── src/
    ├── protocol.ts
    ├── core/
    │   ├── model.ts            # 类型定义与默认值
    │   ├── ledger.ts           # 注意力账本纯状态机（含 w: 晋升、priorUnseen、撤销、对账）
    │   ├── project.ts          # project() 纯函数、排序、标题去重、viewHash、counts
    │   ├── timing.ts           # 相对时间格式化（zh/en）
    │   └── i18n.ts             # 中/英文案
    ├── worker/
    │   ├── index.ts            # activate / deactivate、两阶段水合、事件、命令、状态栏、跳转降级
    │   ├── registry.ts         # workspaceListId / workspaceId 别名表、项目与工作区目录
    │   ├── storage.ts          # ledger & ledger.recent 持久化、migrateLedger、220 KiB 体积守卫
    │   └── sync.ts             # 150ms 节流合并 + 200 KiB 降级 invalidate
    ├── panel/
    │   ├── main.ts             # 常驻顶栏 + 可替换列表容器 + 本地搜索过滤 + 250ms data-since tick
    │   ├── render.ts           # 纯字符串渲染（XSS esc 转义、状态色、@container 单栏密度）
    │   ├── styles.ts           # --orca-* 主题样式
    │   └── icons.ts            # 内联 SVG 图标
    └── tests/
        ├── ledger.test.ts      # 状态机全分支（done 不跳过、w: 晋升、priorUnseen、markAllRead 撤销、截断禁剪枝）
        ├── project.test.ts     # 排序、标题去重、隐藏项目降权、viewHash、counts、行截断
        ├── render.test.ts      # 列表渲染、XSS 转义、空态/同步中/截断提示、常驻顶栏契约
        └── worker.test.ts      # orca/testing Worker 契约测试（两阶段水合、jump 降级、focused:false 降级、立即落盘）
```

### 必过本地验收门禁
```sh
cd orca-fleet-console
orca plugin types .
orca plugin validate . --json
orca plugin check . --json
orca plugin test . --json
npm exec --offline --package=typescript@5.8.3 -- tsc -p . --noEmit
```

### 分期路线
- **v1（当前落地范围）**：上述全部能力 + 完整测试与门禁通过。
- **v1.5**：启用 `groupBy: 'workspace'` 多 pane 二级展开；按 Agent / 本地远程快筛。
- **v2**：可选 `history:read` / `agent:launch`（历史会话 + 显式恢复）、按需单会话摘要、置顶/静音（`flags`）、左侧栏 `sidebarCards` 适配。
