import type { ActivityStatus, AgentState, LookKey } from './model'

const en = {
  look: { think: 'Think', read: 'Read', list: 'List', edit: 'Edit', write: 'Write', shell: 'Shell', search: 'Search', web: 'Web', browser: 'Browser', agent: 'Agent', plan: 'Plan', ask: 'Ask', mcp: 'MCP', orca: 'Orca', skill: 'Skill', other: 'Other' } satisfies Record<LookKey, string>,
  status: { running: 'Running', asking: 'Needs approval', completed: 'Completed', failed: 'Failed', canceled: 'Canceled', unknown: 'Unconfirmed', working: 'Working', waiting: 'Waiting', blocked: 'Needs approval', done: 'Idle' } satisfies Record<ActivityStatus | AgentState, string>,
  shortStatus: { working: 'Working', waiting: 'Waiting', blocked: 'Needs OK', done: 'Idle', unknown: 'Unknown' } satisfies Record<AgentState, string>,
  streams: (n: number) => `${n} stream${n === 1 ? '' : 's'}`,
  archived: 'Archived', archivedSummary: (n: number) => `${n} archived`,
  archivedEmptyTitle: 'No active sessions', archivedEmpty: 'Removed sessions from the sidebar are tucked into Archived below.',
  reset: 'Clear', confirmClear: 'Confirm clear history', confirm: 'Clear local history across all workspaces?', cancel: 'Cancel', focus: 'Focus terminal',
  empty: 'Start an agent in this workspace to view live steps.', emptyTitle: 'No activity here yet',
  waitingTool: 'Waiting for first tool call…', remote: 'SSH / remote · status only',
  collapseAll: 'Collapse all', expandAll: 'Expand all', collapseCard: 'Collapse agent', expandCard: 'Expand agent',
  steps: (n: number) => `${n} step${n === 1 ? '' : 's'}`, earlier: (n: number) => `${n} earlier steps`, files: (n: number) => `${n} file${n === 1 ? '' : 's'}`,
  uncounted: 'uncounted', loading: 'Loading…', retry: 'Sync failed · retrying…', retryBtn: 'Retry', dropped: 'Dropped events', truncated: 'Recent history only', storage: 'Storage unavailable',
  badgeTooltip: (active: number, asks: number) => `Activity Trace · ${active} working · ${asks} waiting`,
  command: 'Command', path: 'Path', diff: 'Diff', note: 'Note', error: 'Error', exit: 'Exit', unavailable: 'No further details', noFocus: 'Terminal unavailable', unknown: 'Unassigned', agentFallback: 'Agent', failed: 'Action failed'
}
const zh: typeof en = {
  look: { think: '思考', read: '读取', list: '目录', edit: '编辑', write: '写入', shell: '命令', search: '搜索', web: '联网', browser: '浏览器', agent: '子代理', plan: '计划', ask: '提问', mcp: 'MCP', orca: 'Orca', skill: '技能', other: '其他' },
  status: { running: '运行中', asking: '等你批准', completed: '已完成', failed: '失败', canceled: '已取消', unknown: '待确认', working: '工作中', waiting: '等待操作', blocked: '等你批准', done: '空闲' },
  shortStatus: { working: '工作中', waiting: '待操作', blocked: '待批准', done: '空闲', unknown: '未知' },
  streams: n => `${n} 个会话`,
  archived: '已归档', archivedSummary: n => `${n} 个已归档`,
  archivedEmptyTitle: '当前没有活跃会话', archivedEmpty: '从侧边栏移除的历史会话已收纳至下方归档，点击可展开查看。',
  reset: '清空', confirmClear: '确认清空历史', confirm: '清空所有工作区的本地历史？', cancel: '取消', focus: '聚焦终端',
  empty: '在当前工作区启动代理即可实时查看步骤。', emptyTitle: '尚无活动',
  waitingTool: '等待首次工具调用…', remote: 'SSH / 远程 · 仅显示状态',
  collapseAll: '全部收起', expandAll: '全部展开', collapseCard: '收起卡片', expandCard: '展开卡片',
  steps: n => `${n} 步`, earlier: n => `前面 ${n} 步`, files: n => `${n} 个文件`,
  uncounted: '处未计行数', loading: '加载中…', retry: '同步失败，正在重试…', retryBtn: '重试', dropped: '丢失事件', truncated: '仅显示近期记录', storage: '存储不可用',
  badgeTooltip: (active, asks) => `活动追踪 · ${active} 工作中 · ${asks} 等待操作`,
  command: '命令', path: '路径', diff: '差异', note: '内容', error: '错误', exit: '退出码', unavailable: '没有更多详情', noFocus: '终端不可用', unknown: '未归属', agentFallback: '代理', failed: '操作失败'
}
export function strings(locale: string) { return /^zh(?:[-_]|$)/i.test(locale) ? zh : en }
