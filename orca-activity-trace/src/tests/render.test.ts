import { assert, test } from 'orca/testing'
import { demoData } from '../worker/demo'
import { defaults, type TraceSnapshot } from '../core/model'
import { render, UiState } from '../panel/render'
import { CSS } from '../panel/styles'
import { icons, resolveModelBrand } from '../panel/icons'

function sample(): TraceSnapshot {
  return { epoch:'e',revision:1,demo:true,health:{droppedEvents:0,truncated:false,storageError:false},settings:defaults,streams:demoData().streams }
}
test('demo: fold row, live timer, failure, remote, agent badges and model header survive both languages', () => {
  const data = sample(), ui = new UiState()
  const html = render(data,ui,'zh-CN')
  assert(!html.includes('data-action="demo"') && !html.includes('data-action="scope"'))
  for (const label of ['前面 3 步','等你批准','仅显示状态','退出码 1','data-since','+5','−1','claude-sonnet','gpt-6.3-astra','class="agent-avatar"']) assert(html.includes(label),label)
  assert.match(render(data,ui,'en-US'),/3 earlier steps/)
  ui.expanded.set('demo-turn-1',true)
  const expandedHtml = render(data,ui,'zh')
  assert.match(expandedHtml,/src\/tokens.ts/)
  assert.equal(expandedHtml.match(/<i class="(add|remove|none)"/g)?.length,10)
  assert.match(render(data,ui,'zh-CN'),/全部收起/)
  ui.collapsed.add(data.streams[0].key)
  const oneCollapsed = render(data,ui,'zh-CN')
  assert.match(oneCollapsed,/class="collapsed"/)
  assert.match(oneCollapsed,/12 步/)
  assert(!oneCollapsed.includes('npm test -- --coverage'))
  for (const st of data.streams) ui.collapsed.add(st.key)
  assert.match(render(data,ui,'zh-CN'),/全部展开/)
  const collapsed = render(data,ui,'en-US')
  assert.match(collapsed,/aria-label="Expand all"/)
  assert(collapsed.includes(icons.chevronsUpDown))
  assert.match(CSS,/prefers-reduced-motion/)
})
test('agent badges and model marks use independent, local brand artwork', () => {
  const data = sample()
  data.streams[2].model = 'MiniMax-M4'
  const html = render(data,new UiState(),'en')
  for (const [agent,model,brand] of [['claude','claude-sonnet','claude'],['codex','gpt-6.3-astra','openai'],['pi','MiniMax-M4','minimax']]) {
    assert(html.includes(`class="agent-avatar" data-brand="${agent}" width="24" height="24"`))
    assert(html.includes(`class="model-tag" title="${model}"><svg class="model-logo" data-brand="${brand}" width="13" height="13"`))
    assert(html.includes(`<code class="model-name clip">${model}</code>`))
  }
  for (const [brand,names] of Object.entries({
    openai:['G.P.T 5','o1','o3-mini','O4','codex','openai/gpt-5'], claude:['Opus','Sonnet','haiku'],
    gemini:['Gemini-3'], minimax:['Mini Max'], deepseek:['Deep-Seek'], mimo:['MiMo','Xiaomi'],
    qwen:['Qwen'], kimi:['Kimi'], glm:['GLM'], grok:['Grok'], chip:['other','not-gpt']
  })) for (const name of names) assert.equal(resolveModelBrand(name),brand)
  data.streams[0].agent = 'antigravity'
  assert.match(render(data,new UiState(),'en'),/data-brand="antigravity"[^>]+viewBox="0 0 35 33"/)
  assert(!/<svg(?![^>]*aria-hidden="true")|<img|<linearGradient|\bhref=/.test(html))
  assert.match(CSS,/@media\(max-width:309px\).*\.model-tag \{ display:none/)
})
test('icon controls, inline confirmation and stream summary respect locale and state', () => {
  const data = sample(), ui = new UiState()
  const demo = render(data,ui,'zh')
  assert(demo.includes(icons.chevronsDownUp) && demo.includes(icons.trash))
  assert.match(demo,/data-action="reset"[^>]*disabled/)
  assert.match(demo,/2 工作中[^]*1 待批准/)
  assert(!demo.includes('data-action="clear"'))
  data.demo = false
  data.streams[0].terminalId = 'local'
  ui.confirm = true
  const html = render(data,ui,'zh')
  for (const [action,label] of [['collapseAll','全部收起'],['reset','清空'],['clear','确认清空历史'],['cancel','取消'],['focus','聚焦终端']]) {
    assert.match(html,new RegExp(`<button class="icon-btn[^"]*" data-action="${action}"[^>]*title="${label}" aria-label="${label}"><svg`))
  }
  assert.match(html,/<div class="topbar">[^]*<aside class="confirm-bar">[^]*<\/aside>\s*<\/div>/)
  data.streams[1].state = 'waiting'
  assert.match(render(data,ui,'zh'),/1 待操作/)
  for (const st of data.streams) st.state = 'done'
  assert.match(render(data,ui,'en'),/>3 streams</)
  assert.match(render(data,ui,'zh'),/>3 个会话</)
})
test('trailing-slash paths, unknown-only groups, empty state and HTML escaping', () => {
  const data = sample(), ui = new UiState(), unsafe = '\"><img src=x onerror="bad()">&\''
  data.demo = false
  const s = data.streams[0], row = s.rows.at(-1)!
  s.key = s.terminalId = s.workspaceName = s.agent = s.model = row.id = row.summary = unsafe
  ui.details.set(row.id,{command:unsafe,path:unsafe,diff:unsafe,note:unsafe,error:unsafe})
  const html = render(data,ui,'en')
  assert.match(html, /Note<\/small><pre class="note">&quot;/)
  assert.match(render(data,ui,'zh'), /内容<\/small><pre class="note">/)
  assert(!html.includes('<img')); assert(!html.includes('onerror="')); assert.match(html,/&quot;&gt;&lt;img/)
  const edge: TraceSnapshot = {
    epoch:'e', revision:1, demo:false, health:{droppedEvents:0,truncated:false,storageError:false}, settings:defaults,
    streams:[{
      key:'k1', agent:'', workspaceId:'w', workspaceName:'w', terminalId:null, paneKey:null, sessionId:null, hostId:null, generation:1, remoteStatusOnly:false, state:'done', since:1,
      rows:[
        {id:'r1',turn:'t1',tool:'LS',look:'list',summary:'src/panel/',status:'unknown',start:100,end:null},
        {id:'r2',turn:'t1',tool:'LS',look:'list',summary:'/',status:'unknown',start:100,end:null}
      ]
    }]
  }
  const edgeHtml = render({ ...edge, settings: { ...defaults, fold: false } }, new UiState(), 'en')
  assert(edgeHtml.includes('<span class="dir">src/</span><span class="base">panel/</span>'))
  const edgeFolded = render(edge, new UiState(), 'en')
  assert(!edgeFolded.includes('class="model-tag"'))
  assert(edgeFolded.includes('tone-unknown'))
  assert(!edgeFolded.includes('tone-completed'))
  const emptyHtml = render({ ...edge, streams: [] }, new UiState(), 'zh-CN')
  assert.match(emptyHtml,/class="agent-avatar" data-brand="orca" width="36" height="36"/)
  assert(emptyHtml.includes('尚无活动') && !emptyHtml.includes('data-action="collapseAll"'))
  assert.match(emptyHtml,/class="nav-summary"><\/span>/)
})
