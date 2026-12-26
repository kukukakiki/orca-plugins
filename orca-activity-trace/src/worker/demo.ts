import { describeTool } from '../core/classify'
import type { Activity, ActivityDetail, ActivityStatus, ActivityStream } from '../core/model'

export function demoData(now = Date.now()) {
  const details = new Map<string, ActivityDetail>()
  function step(turn: number, tool: string, input: unknown, ago: number, status: ActivityStatus = 'completed'): Activity {
    const id = `demo-${details.size}`, failed = status === 'failed'
    const info = describeTool(tool, input, failed ? { exitCode: 1, error: 'Expected 5 blocks, received 4\n  at diffstat.test.ts:27' } : undefined)
    details.set(id, info.detail)
    return { id, turn: `demo-turn-${turn}`, tool, look: info.look, status, summary: info.summary,
      start: now - ago, end: ['asking','running'].includes(status) ? null : now - ago + 425,
      ...(info.diff ? { changes: info.diff.changes, uncounted: info.diff.uncounted } : {}), ...(failed ? { exitCode: 1 } : {}) }
  }
  function stream(agent: string, workspaceName: string, state: ActivityStream['state'], rows: Activity[], remote = false, model?: string): ActivityStream {
    return { key: `demo:${agent}`, agent, ...(model ? { model } : {}), workspaceId: workspaceName, workspaceName, state, since: now - 8600, rows,
      terminalId: null, paneKey: null, sessionId: null, hostId: remote ? 'ssh:studio' : 'local', remoteStatusOnly: remote, generation: 1 }
  }
  const streams = [
    stream('Claude', 'palette · main', 'working', [
      step(1,'Read',{ path:'src/theme.ts' },38000),
      step(1,'Edit',{ path:'src/theme.ts', oldText:'const hue = 82', newText:'const hue = 155\nconst alpha = 0.75\nexport { hue, alpha }' },35500),
      step(1,'Write',{ path:'src/tokens.ts', create:true, content:'export const size = 5\nexport const gap = 2' },34200),
      step(2,'Grep',{ pattern:'diffBlocks' },22000), step(2,'Read',{ path:'src/diffstat.ts' },21300),
      step(2,'Bash',{ command:'npm test -- diffstat' },19400,'failed'),
      step(3,'Glob',{ pattern:'src/**/*.ts' },15200), step(3,'Read',{ path:'src/colors.ts' },14400),
      step(3,'Think',{ description:'Check contrast across themes' },13200), step(3,'WebSearch',{ query:'OKLCH color spaces' },12100),
      step(3,'Edit',{ path:'src/diffstat.ts', oldText:'const size = 4', newText:'const size = 5' },10400),
      step(3,'Bash',{ command:'npm test -- --coverage' },8400,'running')
    ], false, 'claude-sonnet'),
    stream('Codex', 'docs · preview', 'blocked', [step(4,'Bash',{command:'git push origin preview'},4800,'asking')], false, 'gpt-6.3-astra'),
    stream('Pi', 'studio · staging', 'working', [], true)
  ]
  return { streams, details }
}
