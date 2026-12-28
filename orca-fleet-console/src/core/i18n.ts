const en = {
  bucketNeeds: 'Needs you', bucketUnread: 'Finished · unread', bucketRunning: 'Running', bucketRecent: 'Recently read',
  reasonNeeds: 'Needs you', reasonPermission: 'Waiting for permission', reasonUnread: 'Unread activity',
  outcomeSuccess: 'Completed', outcomeFailure: 'Failed', outcomeUnconfirmed: 'Result unconfirmed',
  stateRunning: 'Running', stateAcknowledged: 'Read', workspace: 'Workspace',
  hiddenTag: 'Hidden', focusedTag: 'Current', remoteTag: 'Remote',
  syncPartial: 'Syncing workspaces and agent sessions…', syncTruncated: 'Some workspace data is unavailable. Refresh to retry.',
  syncDegraded: 'Storage unavailable or full. Changes are in memory only.',
  undoLabel: 'Marked all read', undoAction: 'Undo', rowsTruncated: 'Only the first items in each section are shown.',
  filterNeeds: 'Needs you', filterUnread: 'Unread', filterRunning: 'Running',
  searchPlaceholder: 'Search sessions, projects or branches…',
  empty: 'No sessions yet', emptySearch: 'No matches. Try a different search.',
  emptyHint: 'Start an agent in Orca or refresh to check for updates.',
  syncingHint: 'Syncing workspaces…', refresh: 'Refresh', refreshed: 'Up to date',
  fallback: 'Workspace opened. Session not focused.', focused: 'Terminal focused', opening: 'Opening…',
  openFailed: 'Could not open. Click the row to retry.', missing: 'Workspace unavailable. Refresh to check again.',
  unavailable: 'Request failed. Try refreshing.', open: 'Open', markRead: 'Mark read',
  remove: 'Remove unavailable item from inbox', markAllRead: 'Mark all read', listLabel: 'Fleet Console sessions',
  messages: 'messages', terminals: 'terminals', tokens: 'tokens', created: 'Created', updated: 'Updated',
  offline: 'Unavailable', removed: 'Removed from inbox', read: 'Marked read'
}

const zh: typeof en = {
  bucketNeeds: '需处理', bucketUnread: '运行完未查', bucketRunning: '正在运行', bucketRecent: '最近已读',
  reasonNeeds: '等你处理', reasonPermission: '等待权限审批', reasonUnread: '工作区有未读活动',
  outcomeSuccess: '已完成', outcomeFailure: '失败', outcomeUnconfirmed: '结果待确认',
  stateRunning: '运行中', stateAcknowledged: '已读', workspace: '未命名工作区',
  hiddenTag: '隐藏', focusedTag: '当前', remoteTag: '远程',
  syncPartial: '正在同步工作区和会话…', syncTruncated: '部分工作区数据未加载，请刷新重试。',
  syncDegraded: '存储不可用或已满，变更暂存在内存中。',
  undoLabel: '已全部标记已查', undoAction: '撤销', rowsTruncated: '每段仅展示前几条记录。',
  filterNeeds: '需处理', filterUnread: '未查', filterRunning: '运行中',
  searchPlaceholder: '搜索会话、项目或分支…',
  empty: '暂无会话', emptySearch: '没有匹配的会话，请换个关键词。',
  emptyHint: '在 Orca 中启动 Agent，或点击刷新检查更新。',
  syncingHint: '正在同步工作区…', refresh: '刷新', refreshed: '已刷新',
  fallback: '已打开工作区，未定位具体会话。', focused: '已定位终端', opening: '正在打开…',
  openFailed: '打开失败，点击本行重试。', missing: '工作区暂不可用，请刷新确认。',
  unavailable: '操作失败，请刷新重试。', open: '打开', markRead: '标为已查',
  remove: '从收件箱移除失联记录', markAllRead: '全部已查', listLabel: 'Fleet Console 会话列表',
  messages: '条消息', terminals: '个终端', tokens: 'Token', created: '创建', updated: '更新',
  offline: '失联', removed: '已从收件箱移除', read: '已标为已查'
}

export type Strings = typeof en
export function strings(locale: string): Strings {
  return /^zh(?:-|$)/i.test(locale) ? zh : en
}
