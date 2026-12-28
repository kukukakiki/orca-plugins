# Vivid Activity Trace

Orca ≥ 1.4.274 原生侧栏插件。无需构建、npm 运行时依赖、网络或外部资源。Orca 直接加载 `src/worker/index.ts` 和 `src/panel/main.ts`。

- **Mod+Alt+V** 切换右侧栏，在 **Activity Trace** 中查看当前或全部工作区。点击 ↗ 才调用 `terminal.focus`。未归属的终端只在「全部」中出现；已识别的远程工作区仅显示状态。
- 点击摘要展开分段，点击步骤查看可用的命令、路径、Diff、思考片段、结果和错误。`blocked` 和 `waiting` 表示等待人工操作，不表示已经批准。
- 执行 `activity-trace.demo` 可查看合成数据，再执行一次回到真实记录；演示不覆盖或写入真实记录。`activity-trace.scope` 切换工作区范围，`activity-trace.reset` 清空所有工作区的历史和检查点。
- Orca 设置中可调整 `scope`、`transcripts`、`fold`、`foldFailed`、`density`、`strength`、`loader`、`statusBar`。面板跟随 Orca 的语言、明暗主题和系统减少动画偏好。

## 数据与权限

Worker 通过 `agent:read` 和 `workspace:read` 读取 Orca 的工具事件和工作区上下文。`workspace:write` 只用于用户主动聚焦终端。设置和检查点分别使用 `settings:own`、`storage:own`。不发送命令，不保存用户提示词正文。

### 本机 Transcript 补全

`transcripts` 默认开启。可信 Worker 使用运行 Orca 的本机账号权限，每秒为已知 `sessionId` 的本地会话增量读取 JSONL，按调用 ID 补齐 Hook 漏掉的步骤、思考及工具结果。原生 Antigravity 对话不需要终端或 Hook。范围设置 `scope` 只过滤显示，不限制采集。SSH / 远程工作区仅显示状态，不读取远端日志。演示期间暂停读取；关闭 `transcripts` 可停止读取，Hook 仍工作。关闭不会删除已展示的活动。清空历史只清插件记录，不修改源文件；重新发现会话或重启后，开启补全时可能从源文件重新加载。

| 来源 | 本机读取位置 |
| --- | --- |
| Antigravity | `<base>/agy-sessions/<spaceHex>/brain/<sessionId>/.system_generated/logs/transcript.jsonl`。`base` 优先用 `ORCA_USER_DATA_PATH`，否则 macOS 为 `~/Library/Application Support/orca`、Linux 为 `~/.config/Orca`、Windows 为 `%APPDATA%/Orca`。从结构化 `paneKey` 末段 UUID 去掉连字符得到 `spaceHex`，无法解析时才在 `agy-sessions` 下逐个检查一级空间目录。 |
| Claude Code | `<CLAUDE_CONFIG_DIR 或 ~/.claude>/projects/*/<sessionId>.jsonl` |
| Codex | `<CODEX_HOME 或 ~/.codex>/sessions/**/rollout-*-<sessionId>.jsonl` |
| Pi | `<PI_CODING_AGENT_SESSION_DIR>/**/*_<sessionId>.jsonl`；未设置时从 `<PI_CODING_AGENT_DIR 或 ~/.pi/agent>/sessions` 查找。 |

只在上述目录内有限查找、缓存命中路径，不跟随日志文件或目录符号链接。单文件每轮最多读取 2 MiB，等换行后按 UTF-8 解析；跳过损坏或超过 512 KiB 的行。未找到、无权限或版本格式不匹配时可能无法补全。仅展示日志中已有的可读思考或摘要，不解密、不展示 Codex 密文。

Hook 只同步入队。在 Worker 中处理最多 1,024 条待处理事件，拥塞时优先保留结束和状态事件。每流保留 400 步，全局最多 1,500 步。思考和工具详情仅留在内存，点击时才向面板提供详情，单项上限 4,096 字符。检查点仅保存最近最多 150 条经脱敏的非思考摘要及关联元数据（含调用 ID 摘要值，小于 128 KiB），不写入详情或原始调用 ID。思考、命令、工具输出、路径和工作区名称仍可能包含私人信息；凭证模式匹配并非完整的秘密检测器。分享截图前请检查内容。

缺少明确成功信号的结果、结束时未收到结果的步骤以及重启前未结束的步骤显示为待确认。无调用 ID 时只关联唯一候选。仅统计确认成功且有可靠基线的行变化；没有旧内容或新建标记的写入、残缺补丁和过大 Diff 列为未计行数。折叠耗时为时间跨度，不累加并行调用。

## 本地验证

```sh
orca plugin types .
orca plugin validate . --json
orca plugin check . --json
orca plugin test . --json
npm exec --offline --package=typescript@5.8.3 -- tsc -p . --noEmit
```

`check` 不挂载 HTML 面板。`src/tests/` 中另有纯渲染、同步竞态和 `orca/testing` Worker 契约测试。可使用 `orca plugin dev watch .` 在 Orca 中手动预览。

MIT，来源和归属见 `LICENSE` 与 `NOTICE`。
