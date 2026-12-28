import { assert, mockHost, mountWorker, test, type TestWorker } from 'orca/testing'
import * as worker from '../worker/index'
import { TraceStore } from '../worker/store'
import { ContextRegistry } from '../worker/context'
import { appendFileSync, mkdirSync, mkdtempSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { tmpdir } from 'node:os'
import { Buffer } from 'node:buffer'
import type { OrcaWorkerApi } from 'orca/worker'
import { JsonlTail } from '../worker/transcript/tail'

const context = { workspaceId:'w1', branch:'main', displayName:'studio', terminals:[{id:'t1'}] }
const results = {
  'workspace.readContext':context,
  'workspace.list':{workspaces:[{id:'w1',kind:'folder',name:'studio',path:'/studio',branch:null,hostId:'local'},{id:'w2',kind:'folder',name:'staging',path:'/stage',branch:null,hostId:'ssh:team'}],truncated:false},
  'agents.list':{agents:[]}, 'terminal.list':{terminals:[{id:'t2'}],truncated:false}, 'terminal.focus':{focused:true}, 'statusBar.update':{ok:true}
}
const call = {agent:'claude',workspaceId:'w1',terminalId:'t1',tool:'Bash',input:{command:'npm test --token notForDisplay'},callId:'c1'}
const status = { workspaceId:'w1',terminalId:'t1',paneKey:'p1',sessionId:'session-1' }
async function read(w: TestWorker) {
  const data = await w.request('trace.sync',{})
  if (!('snapshot' in data)) throw Error('expected snapshot')
  return data.snapshot
}
test('Orca hooks pass, rekey in flight, mark approvals, focus only on request and settle at done', async () => {
  const host = mockHost({results})
  const w = await mountWorker(worker,{host})
  try {
    const before = await w.hooks.fire('agent.tool.before',call)
    assert.equal(before.kind,'continue')
    const first = await read(w)
    assert.equal(first.streams[0].key,'t:t1')
    const id = first.streams[0].rows[0].id
    assert(!JSON.stringify(first).includes('notForDisplay'))
    for (const state of ['waiting','blocked'] as const) {
      await w.emit('agent.status.changed',{...status,state,receivedAt:Date.now()})
      const {streams} = await read(w)
      assert.equal(streams.length,1); assert.equal(streams[0].key,'s:session-1')
      assert.equal(streams[0].rows[0].status,'asking'); assert.equal(streams[0].rows[0].id,id)
    }
    const after = await w.hooks.fire('agent.tool.after',{...call,input:{},output:{exitCode:1,error:'password=redacted'}})
    assert.equal(after.kind,'continue')
    const detail = await w.request('trace.detail',{id})
    assert.equal(detail?.command,'npm test --token ***'); assert.equal(detail?.error,'password=***')
    assert.equal(host.callsOf('terminal.focus').length,0)
    assert.deepEqual(await w.request('trace.focus',{key:'s:session-1'}),{focused:true})
    assert.deepEqual(host.callsOf('terminal.focus'),[{terminalId:'t1'}])
    const prompt = await w.hooks.fire('agent.prompt.before',{agent:'claude',terminalId:'t1',prompt:'private-prompt',inputKind:'driving'})
    assert.equal(prompt.kind,'continue')
    await w.hooks.fire('agent.tool.before',{...call,callId:'c2'})
    await w.emit('agent.status.changed',{...status,state:'done',receivedAt:Date.now()})
    const last = await read(w), rows = last.streams[0].rows
    assert.equal(rows[0].status,'failed'); assert.equal(rows[1].status,'unknown'); assert.notEqual(rows[0].turn,rows[1].turn)
    assert(!JSON.stringify(last).includes('private-prompt'))
    const incremental = await w.request('trace.sync',{epoch:first.epoch,revision:first.revision})
    assert('deltas' in incremental && incremental.deltas.length >= 1)
    await new Promise(r => setTimeout(r,140))
    assert(w.posts.some(x => x.event === 'trace.delta'))
    assert(host.callsOf('statusBar.update').length > 0)
    assert.deepEqual(w.refusals,[]); assert.deepEqual(w.logs,[])
  } finally { await w.deactivate() }
  assert(!JSON.stringify(host.data().storage).includes('private-prompt'))
})

test('workspace routing: never infer focus, only status for SSH, scope, settings and demo commands', async () => {
  const host = mockHost({results,settings:{loader:'snake',statusBar:false}})
  const w = await mountWorker(worker,{host})
  try {
    await w.hooks.fire('agent.tool.before',{...call,terminalId:'unassigned',workspaceId:null})
    await w.emit('agent.status.changed',{workspaceId:'w2',terminalId:'t2',paneKey:'p2',state:'working',receivedAt:Date.now()})
    await w.hooks.fire('agent.tool.before',{...call,terminalId:'t2',workspaceId:'w2'})
    assert.equal((await read(w)).streams.length,0)
    await w.command('activity-trace.scope')
    const all = await read(w)
    assert.equal(all.settings.scope,'all'); assert.equal(all.settings.loader,'snake')
    assert.equal(all.streams.length,2)
    const ssh = all.streams.find(s => s.remoteStatusOnly)
    assert(ssh, JSON.stringify({all, calls:host.calls, refusals:w.refusals}))
    assert.equal(ssh.rows.length,0); assert.equal(ssh.hostId,'ssh:team')
    assert.equal(all.streams.find(s => s.terminalId === 'unassigned')?.workspaceId,null)
    await w.emit('workspace.changed',{context:{...context,workspaceId:'w2',terminals:[{id:'t2'}]}})
    await w.request('trace.setScope',{scope:'focused'})
    assert.equal((await read(w)).streams[0].terminalId,'t2')
    await w.command('activity-trace.demo')
    assert((await read(w)).demo)
    assert.equal((await w.request('trace.focus',{key:'t:t2'})).focused,false)
    assert.equal(await w.request('trace.setDemo',{on:false}),false)
    await w.command('activity-trace.reset'); assert.equal((await read(w)).streams.length,0)
    assert.deepEqual(w.refusals,[]); assert.deepEqual(w.logs,[])
  } finally { await w.deactivate() }
})

test('startup uses the host agent list and keeps a known SSH terminal status-only even without hook workspaceId', async () => {
  const host = mockHost({settings:{statusBar:false},results:{
    ...results,
    'workspace.readContext':{...context,workspaceId:'w2',terminals:[]},
    'agents.list':{agents:[{terminalId:'t2',agent:'codex',title:null,state:'waiting',stateStartedAt:1,sessionId:'seed'}]}
  }})
  const w = await mountWorker(worker,{host})
  try {
    await w.hooks.fire('agent.tool.before',{...call,terminalId:'t2',workspaceId:null})
    const {streams} = await read(w)
    assert.equal(streams.length,1); assert.equal(streams[0].key,'s:seed')
    assert.equal(streams[0].state,'waiting'); assert.equal(streams[0].rows.length,0)
    assert.deepEqual(host.callsOf('terminal.list'),[{workspaceId:'w2'}])
    assert.equal((host.callsOf('statusBar.update')[0] as {visible:boolean}).visible,false)
    assert.deepEqual(w.refusals,[])
  } finally { await w.deactivate() }
})
test('checkpoint restores unknown instead of green; reset clears storage across mounts', async () => {
  const host = mockHost({results})
  let w = await mountWorker(worker,{host})
  await w.hooks.fire('agent.tool.before',call); await w.deactivate()
  assert(!JSON.stringify(host.data().storage).includes('notForDisplay'))
  w = await mountWorker(worker,{host})
  try {
    const restored = await read(w)
    assert.equal(restored.streams[0].rows[0].status,'unknown')
    await w.hooks.fire('agent.tool.after',{...call,output:{exitCode:0}})
    const confirmed = await read(w)
    assert.equal(confirmed.streams[0].rows.length,1)
    assert.equal(confirmed.streams[0].rows[0].status,'completed')
    await w.request('trace.reset'); assert.deepEqual(host.data().storage,{})
    const clean = await w.request('trace.sync',{epoch:restored.epoch,revision:restored.revision})
    assert('snapshot' in clean && !clean.snapshot.streams.length)
  } finally { await w.deactivate() }
})

function setup() {
  const store = new TraceStore()
  const registry = new ContextRegistry((from,to) => store.rekey(from,to),key => store.retire(key))
  const ctx = registry.resolve(call)
  return { store, registry, ctx }
}
test('store: after first, idempotence, no-id pairing, ambiguous calls remain open, generation rollover', () => {
  const {store,registry,ctx} = setup()
  store.tool(ctx,'after',{...call,input:{},output:{exitCode:1}},120)
  store.tool(ctx,'before',call,100); store.tool(ctx,'before',call,101)
  store.tool(ctx,'after',{...call,output:{exitCode:0}},140)
  const noId = {...call,callId:undefined}
  store.tool(ctx,'before',noId,200); store.tool(ctx,'after',{...noId,output:{ok:true}},230)
  store.tool(ctx,'before',{...call,callId:'p1'},300); store.tool(ctx,'before',{...call,callId:'p2'},310)
  store.tool(ctx,'after',{...noId,output:{success:true}},350)
  const rows = store.view()[0].rows
  assert.deepEqual(rows.map(r => r.status),['failed','completed','running','running','completed'])
  assert.equal(rows[0].start,100)
  const first = registry.resolve(status)
  const next = registry.resolve({...status,sessionId:'session-2'})
  assert.equal(next.generation,first.generation+1); assert.equal(store.view()[0].terminalId,null)
})
test('terminal reuse across workspaces cannot reassign previous activity', () => {
  const {store,registry,ctx} = setup()
  store.tool(ctx,'before',call,5)
  const next = registry.resolve({terminalId:'t1',workspaceId:'other'})
  store.status(next,'working',10)
  assert.equal(next.generation,2)
  assert.equal(store.view().find(s => s.workspaceId === 'other')?.rows.length,0)
  assert.equal(store.view().find(s => s.workspaceId === 'w1')?.terminalId,null)
})
test('workspaceListId alias attributes remote status without retaining the provisional tool', () => {
  const {store,registry,ctx} = setup()
  registry.catalog([{id:'remote-list-id',hostId:'runtime:paired',name:'Paired'}])
  store.tool(ctx,'before',call,120)
  const linked = registry.resolve({...status,workspaceListId:'remote-list-id'})
  store.status(linked,'waiting',100)
  const [s] = store.view()
  assert.equal(s.workspaceId,'remote-list-id'); assert.equal(s.remoteStatusOnly,true)
  assert.equal(s.rows.length,0); assert.equal(s.state,'waiting')
  assert.equal(registry.resolve({paneKey:'p1'}).key,s.key)
})
test('store: failed edits do not count; history is capped per stream and globally', () => {
  const {store,registry,ctx} = setup()
  store.tool(ctx,'after',{...call,tool:'Edit',input:{path:'x',oldText:'a',newText:'b'},output:{error:'no'}},1)
  assert.equal(store.view()[0].rows[0].changes,undefined)
  for (let i=0; i<5; i++) {
    const context = registry.resolve({terminalId:`term-${i}`})
    for (let n=0; n<410; n++) store.tool(context,'before',{...call,callId:String(n)},1000*i+n)
  }
  const streams = store.view()
  assert(streams.every(s => s.rows.length<=400)); assert.equal(streams.flatMap(s => s.rows).length,1500)
})

function lines(...rows: unknown[]) { return rows.map(r => JSON.stringify(r) + '\n').join('') }
function fixture() {
  const base = mkdtempSync(join(tmpdir(), 'activity-trace-'))
  const roots = { orca:base, claude:join(base,'.claude'), codex:join(base,'.codex'), piSessions:join(base,'.pi/agent/sessions') }
  function file(name: string, ...rows: unknown[]) {
    const path = join(base,name)
    mkdirSync(dirname(path),{recursive:true}); writeFileSync(path,lines(...rows))
    return path
  }
  async function mount(host: ReturnType<typeof mockHost>) {
    let runtime!: worker.ActivityTraceRuntime, api!: OrcaWorkerApi
    const w = await mountWorker({
      default(orca) { api = orca; runtime = new worker.ActivityTraceRuntime(orca,roots); runtime.register() },
      deactivate() { return runtime.stop() }
    },{host})
    await runtime.ready
    return { w, runtime, api, poll: () => runtime.pollTranscripts() }
  }
  return { base, file, mount, clean: () => rmSync(base,{recursive:true,force:true}) }
}
const space = '01234567-89ab-cdef-0123-456789abcdef'
const paneKey = `structured-agent-session-aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa:${space}`
const nativePath = (sid: string, dir = space.replace(/-/g,'')) => `agy-sessions/${dir}/brain/${sid}/.system_generated/logs/transcript.jsonl`
const seed = (sessionId: string, agent: string, terminalId: string | null) =>
  ({ sessionId, agent, terminalId, title:null, state:'working', stateStartedAt:1 })

test('native chat: exact space, decoded arguments, FIFO across polls, precise duration and memory-only thinking', async () => {
  const f = fixture(), host = mockHost({results:{...results,'agents.list':{agents:[seed('native','antigravity',null)]}}})
  const {w,poll} = await f.mount(host)
  try {
    f.file(nativePath('native','other'),{type:'PLANNER_RESPONSE',step_index:9,thinking:'wrong workspace'})
    const path = f.file(nativePath('native'),
      {type:'USER_INPUT',content:'private-prompt'},
      {type:'PLANNER_RESPONSE',created_at:'2026-01-01T00:00:00Z',step_index:4,thinking:'想一想 token=hidden\nprivate-note',tool_calls:[
        {name:'view_file',args:{Path:'"/tmp/example.ts"'}},{name:'run_command',args:{CommandLine:'"curl --token hidden"'}}]},
      {type:'GENERIC',source:'USER',content:'ignore me'})
    await w.emit('agent.status.changed',{workspaceId:'w1',sessionId:'native',paneKey,state:'working',receivedAt:1})
    await Promise.all([poll(),poll()])
    const [s] = (await read(w)).streams
    assert.equal(s.terminalId,null); assert.equal(s.agent,'antigravity')
    assert.deepEqual(s.rows.map(r => r.summary),['想一想 token=***','/tmp/example.ts','curl --token ***'])
    assert.equal(s.rows[0].id,'agy:native:s4:think'); assert.equal(s.rows[1].status,'running')
    assert.equal((await w.request('trace.detail',{id:s.rows[0].id}))?.note,'想一想 token=***\nprivate-note')
    appendFileSync(path,lines(
      {type:'GENERIC',source:'MODEL',status:'DONE',content:'Created At: 2026-01-01T00:00:01Z\nCompleted At: 2026-01-01T00:00:01.423Z\nCommand output:\nCommand exited with code 1 inside stdout'},
      {type:'GENERIC',source:'MODEL',status:'DONE',created_at:'2026-01-01T00:00:03Z',exit_code:7,content:'Created At: 2026-01-01T00:00:01Z\nCommand exited with code 7\npassword=hidden'},
      {type:'USER_INPUT'}, {type:'PLANNER_RESPONSE',step_index:7,created_at:'2026-01-01T00:00:04Z',thinking:'next',tool_calls:[{name:'schedule',args:{DurationSeconds:'60'}}]},
      {type:'GENERIC',source:'MODEL',status:'RUNNING',created_at:'2026-01-01T00:00:05Z',content:'Created At: 2026-01-01T00:00:05Z\nTool is running as a background task'}))
    await poll(); await poll()
    const rows = (await read(w)).streams[0].rows
    const [think,view,run,next,sched] = rows
    assert.equal(rows.length,5); assert.equal(view.id,'agy:native:s4:tc0')
    assert.equal(view.end! - view.start,423); assert.equal(view.status,'completed')
    assert.equal(run.start,view.start); assert.equal(run.end!-run.start,2000)
    assert.equal(run.id,'agy:native:s4:tc1'); assert.equal(run.exitCode,7); assert.equal(run.status,'failed')
    assert.equal(sched.id,'agy:native:s7:tc0'); assert.equal(sched.status,'completed')
    assert.equal(think.turn,run.turn); assert.notEqual(run.turn,next.turn)
    const detail = await w.request('trace.detail',{id:run.id})
    assert.equal(detail?.command,'curl --token ***'); assert.match(detail?.error ?? '',/password=\*\*\*/)
    assert.deepEqual(w.logs,[])
  } finally { await w.deactivate(); f.clean() }
  const saved = JSON.stringify(host.data().storage)
  assert(saved.includes('agy:native:s4:tc1')); assert(!/private-|想一想|hidden|wrong workspace/.test(saved))
})

test('Claude replay: preserve hook identity/start, correct denial, backfill calls, restart without duplicates', async () => {
  const f = fixture(), host = mockHost({results:{...results,'agents.list':{agents:[seed('cc1','claude','t1')]}}})
  const path = f.file('.claude/projects/project/cc1.jsonl',
    {type:'user',message:{content:'never save this prompt'}},
    {type:'assistant',timestamp:10,message:{id:'msg1',content:[{type:'thinking',thinking:'计划\nsecret-note'},{type:'tool_use',id:'opaque-call',name:'Bash',input:{command:'ls'}}]}})
  let {w,poll} = await f.mount(host)
  try {
    const hook = {...call,callId:'opaque-call',input:{command:'ls'}}
    await w.hooks.fire('agent.tool.before',hook)
    await w.hooks.fire('agent.tool.after',{...hook,output:{is_error:true}})
    const [original] = (await read(w)).streams[0].rows
    await poll()
    const [thought,matched] = (await read(w)).streams[0].rows
    assert.equal(thought.id,'cc:cc1:msg1:b0'); assert.equal(thought.turn,matched.turn)
    assert.equal(matched.id,original.id); assert.equal(matched.start,original.start); assert.equal(matched.status,'failed')
    const t = Date.now()+1
    appendFileSync(path,lines(
      {type:'user',timestamp:t,message:{content:[{type:'tool_result',tool_use_id:'opaque-call',is_error:true,content:[{type:'text',text:"The user doesn't want to proceed with this tool use."}]}]}},
      {type:'user',message:{content:'new prompt'}},
      {type:'assistant',timestamp:t+1,message:{id:'msg2',content:[{type:'tool_use',name:'Bash',id:'second',input:{command:'test'}}]}},
      {type:'user',timestamp:t+2,message:{content:[{type:'tool_result',tool_use_id:'second',is_error:true,content:'bash: Permission denied'}]}}))
    await poll()
    const rows = (await read(w)).streams[0].rows
    assert.deepEqual(rows.map(r => r.status),['completed','canceled','failed']); assert.notEqual(rows[1].turn,rows[2].turn)
    assert.equal(rows[1].end,t); assert(!JSON.stringify(rows).includes('secret-note'))
    await w.deactivate()
    assert(!/opaque-call|secret-note|never save|计划/.test(JSON.stringify(host.data().storage)))
    ;({w,poll} = await f.mount(host))
    await poll()
    assert.deepEqual((await read(w)).streams[0].rows.map(r => r.id),rows.map(r => r.id))
  } finally { await w.deactivate(); f.clean() }
})

test('Codex and Pi: readable reasoning only, JSON / patch inputs, failure, late hook, and bounded historical insertion', async () => {
  const f = fixture(), host = mockHost({results:{...results,'agents.list':{agents:[seed('cx','codex','t1'),seed('pi1','pi','t3')]}}})
  const item = (timestamp:number,payload:unknown) => ({type:'response_item',timestamp,payload})
  f.file('.codex/sessions/2026/01/01/rollout-test-cx.jsonl',
    {type:'event_msg',payload:{type:'task_started'}},
    {type:'turn_context',payload:{model:'gpt-6-astra'}},
    item(1,{type:'reasoning',summary:[],encrypted_content:'CIPHERTEXT'}),
    item(2,{type:'reasoning',summary:[{type:'summary_text',text:'plan'}],encrypted_content:'CIPHERTEXT'}),
    item(3,{type:'function_call',call_id:'a',name:'exec_command',arguments:'{"cmd":"npm test"}'}),
    item(4,{type:'function_call_output',call_id:'a',output:'Process exited with code 2\nOutput: no'}),
    {type:'event_msg',payload:{type:'task_started'}},
    item(5,{type:'custom_tool_call',name:'apply_patch',call_id:'b',input:'*** Begin Patch\n*** Add File: x\n+ok\n*** End Patch'}),
    item(6,{type:'custom_tool_call_output',call_id:'b',output:'{"output":"ok","metadata":{"exit_code":0}}'}))
  const pi = f.file('.pi/agent/sessions/work/project/time_pi1.jsonl',
    {type:'message',message:{role:'user',content:'private'}},
    {type:'message',timestamp:7,id:'m',message:{role:'assistant',content:[{type:'thinking',thinking:'check'},{type:'toolCall',name:'read',id:'p',arguments:{path:'x.ts'}}]}},
    {type:'message',timestamp:8,message:{role:'toolResult',toolName:'read',toolCallId:'p',isError:true,content:[{type:'text',text:'not found'}]}})
  const {w,poll} = await f.mount(host)
  try {
    await poll()
    await w.hooks.fire('agent.tool.after',{...call,agent:'codex',tool:'exec_command',callId:'a',input:{},output:{exitCode:0}})
    const snap = await read(w), cxStream = snap.streams.find(s=>s.sessionId==='cx')!, cx = cxStream.rows, rows = snap.streams.find(s=>s.sessionId==='pi1')!.rows
    assert.equal(cxStream.model,'gpt-6-astra')
    assert.deepEqual(cx.map(r=>r.summary),['plan','npm test','x']); assert(!JSON.stringify(snap).includes('CIPHERTEXT'))
    assert.equal(cx[1].exitCode,2); assert.equal(cx[1].status,'failed'); assert.notEqual(cx[1].turn,cx[2].turn)
    assert.deepEqual(cx[2].changes,[{file:'x',added:1,removed:0}])
    assert.deepEqual(rows.map(r=>r.summary),['check','x.ts']); assert.equal(rows[1].status,'failed')
    assert.equal((await w.request('trace.detail',{id:rows[1].id}))?.error,'not found')
    appendFileSync(pi,lines(...Array.from({length:405},(_,i)=>({type:'message',timestamp:500-i,id:`m-${i}`,message:{role:'assistant',content:[{type:'thinking',thinking:`step ${i}`}]}}))))
    await poll()
    const recent = (await read(w)).streams.find(s=>s.sessionId==='pi1')!.rows
    assert.equal(recent.length,400); assert.equal(recent[0].start,101); assert.equal(recent.at(-1)?.start,500)
  } finally { await w.deactivate(); f.clean() }
})

test('poll gating: opt-out, demo, native fallback without pane, remote-only, stop', async () => {
  const f = fixture(), host = mockHost({settings:{transcripts:false},results:{...results,'agents.list':{agents:[seed('local','antigravity',null)]}}})
  const path = f.file(nativePath('local'),{type:'PLANNER_RESPONSE',step_index:0,thinking:'first'})
  f.file(nativePath('remote'),{type:'PLANNER_RESPONSE',step_index:0,thinking:'never read'})
  const {w,api,poll,runtime} = await f.mount(host)
  try {
    await w.emit('agent.status.changed',{workspaceId:'w2',sessionId:'remote',paneKey,state:'working',receivedAt:1})
    await poll(); assert.equal(runtime.store.view().flatMap(s=>s.rows).length,0)
    runtime.setDemo(true); await api.settings.set('transcripts',true); await poll()
    assert.equal(runtime.store.view().flatMap(s=>s.rows).length,0)
    await new Promise(r=>setTimeout(r,0)) // host settings notification
    assert(runtime.snapshot().settings.transcripts)
    runtime.setDemo(false); await poll()
    assert.deepEqual(runtime.store.view().flatMap(s=>s.rows).map(r=>r.summary),['first'])
    await api.settings.set('transcripts',false)
    await new Promise(r=>setTimeout(r,0))
    assert(!runtime.snapshot().settings.transcripts)
    appendFileSync(path,lines({type:'PLANNER_RESPONSE',step_index:1,thinking:'paused'}))
    await poll(); assert.equal((await read(w)).streams[0].rows.length,1)
    await api.settings.set('transcripts',true)
  } finally { await w.deactivate(); f.clean() }
  await poll(); assert.equal(runtime.store.view().flatMap(s=>s.rows).length,1)
})

test('live timer resolves a new hookless terminal, respects Claude is_error and never falls back from an exact native space', async () => {
  const f = fixture(), host = mockHost({results})
  const {w} = await f.mount(host)
  try {
    f.file(nativePath('unmatched','wrong'),{type:'PLANNER_RESPONSE',step_index:1,thinking:'wrong space'})
    f.file('.claude/projects/x/late.jsonl',
      {type:'assistant',message:{id:'m',content:[{type:'tool_use',id:'ok',name:'Read',input:{path:'ok'}},{type:'tool_use',id:'deny',name:'Read',input:{path:'deny'}}]}},
      {type:'user',message:{content:[{type:'tool_result',tool_use_id:'ok',is_error:false,content:'User denied'},
        {type:'tool_result',tool_use_id:'deny',is_error:true,content:'Error: Permission to use Read was denied.'}]}})
    host.respond('agents.list',{agents:[seed('late','claude-code','t1')]})
    await w.emit('agent.status.changed',{...status,sessionId:'late',state:'working',receivedAt:1})
    await w.emit('agent.status.changed',{workspaceId:'w1',sessionId:'unmatched',paneKey,state:'working',receivedAt:1})
    const deadline = Date.now()+3000
    while (Date.now()<deadline && !(await read(w)).streams.some(s=>s.rows.length)) await new Promise(r=>setTimeout(r,50))
    const s = (await read(w)).streams
    assert.deepEqual(s.flatMap(s=>s.rows).map(r=>r.status),['completed','canceled'])
    assert.equal(s.find(s=>s.sessionId==='unmatched')?.rows.length,0)
  } finally { await w.deactivate(); f.clean() }
})

test('UUIDv4-masked paneKey matches raw 32-hex agy-sessions directory and reset re-reads from offset 0', async () => {
  const f = fixture(), host = mockHost({results:{...results,'agents.list':{agents:[seed('masked','antigravity',null)]}}})
  const rawDir = '6f2fa5870046eebb6f9ca251c3f90c5a'
  const maskedPane = 'structured-agent-session-2479c91e-e52b-4425-adbd-b2190b8c74bf:6f2fa587-0046-4ebb-af9c-a251c3f90c5a'
  f.file(nativePath('masked', rawDir), {type:'PLANNER_RESPONSE',step_index:1,thinking:'replayed step'})
  const {w,poll} = await f.mount(host)
  try {
    await w.emit('agent.status.changed',{workspaceId:'w1',sessionId:'masked',paneKey:maskedPane,state:'working',receivedAt:1})
    await poll()
    assert.deepEqual((await read(w)).streams[0]?.rows.map(r=>r.summary),['replayed step'])
    await w.command('activity-trace.reset')
    assert.equal((await read(w)).streams.length,0)
    await w.emit('agent.status.changed',{workspaceId:'w1',sessionId:'masked',paneKey:maskedPane,state:'working',receivedAt:2})
    await poll()
    assert.deepEqual((await read(w)).streams[0]?.rows.map(r=>r.summary),['replayed step'])
  } finally { await w.deactivate(); f.clean() }
})

test('structured Pi session: resolves real agent instead of antigravity and tails path-based sessionId within piSessions', async () => {
  const f = fixture()
  const piFile = f.file('.pi/agent/sessions/--work--/2026-12-25T15-01-23-157Z_pi-uuid-1.jsonl',
    {type:'model_change',timestamp:'2026-12-25T15:01:23.500Z',provider:'openai-codex',modelId:'gpt-6.3-astra'},
    {type:'message',timestamp:'2026-12-25T15:01:23.800Z',id:'m0',message:{role:'user',content:[{type:'text',text:'Inspect repo carefully'}]}},
    {type:'message',timestamp:'2026-12-25T15:01:24.000Z',id:'m1',message:{role:'assistant',content:[
      {type:'thinking',thinking:'inspect repo'},
      {type:'toolCall',id:'tc1',name:'bash',arguments:{command:'ls -la'}}
    ]}},
    {type:'message',timestamp:'2026-12-25T15:01:25.000Z',id:'m2',message:{role:'toolResult',toolCallId:'tc1',toolName:'bash',isError:false,content:[{type:'text',text:'ok'}]}})
  const outsideFile = f.file('outside/escape.jsonl',
    {type:'message',timestamp:'2026-12-25T15:01:24.000Z',id:'m9',message:{role:'assistant',content:[{type:'thinking',thinking:'must not read'}]}})
  const host = mockHost({results})
  const {w,poll} = await f.mount(host)
  try {
    await w.emit('agent.status.changed',{workspaceId:'w1',sessionId:piFile,paneKey,state:'working',receivedAt:1})
    assert.equal((await read(w)).streams[0].agent,'')
    host.respond('agents.list',{agents:[seed(piFile,'pi',null),seed(outsideFile,'pi',null)]})
    await poll()
    const [piStream] = (await read(w)).streams
    assert.equal(piStream.agent,'pi')
    assert.equal(piStream.model,'gpt-6.3-astra')
    assert.equal(piStream.title,'Inspect repo carefully')
    assert.deepEqual(piStream.rows.map(r=>r.summary),['inspect repo','ls -la'])
    assert.deepEqual(piStream.rows.map(r=>r.status),['completed','completed'])
    assert.equal(piStream.rows[1].end! - piStream.rows[1].start,1000)
    await w.emit('agent.status.changed',{workspaceId:'w1',sessionId:outsideFile,paneKey:'structured-agent-session-other:11111111-1111-4111-a111-111111111111',state:'working',receivedAt:2})
    await poll()
    const escaped = (await read(w)).streams.find(s=>s.sessionId===outsideFile)
    assert.equal(escaped?.agent,'pi')
    assert.equal(escaped?.rows.length,0)
  } finally { await w.deactivate(); f.clean() }
})

test('tail: UTF-8 split across reads and polls, incomplete lines, size cap, truncation, rotation and symlinks', async () => {
  const f = fixture(), path = f.file('logs/test.jsonl'), tail = new JsonlTail(), seen: unknown[] = []
  let resets = 0
  const poll = () => tail.read(f.base,path,()=>true,()=>{resets++},v=>seen.push(v))
  try {
    const bytes = Buffer.from(' '.repeat(65534) + '"好界"\n')
    writeFileSync(path,bytes.subarray(0,65537)); await poll(); assert.equal(seen.length,0)
    appendFileSync(path,bytes.subarray(65537,-1)); await poll(); assert.equal(seen.length,0)
    appendFileSync(path,'\ninvalid\n' + lines('x'.repeat(512*1024),2)); await poll(); await poll()
    assert.deepEqual(seen,['好界',2])
    writeFileSync(path,lines(3)); await poll()
    renameSync(path,path+'.old'); writeFileSync(path,lines(4,5)); await poll()
    assert.equal(resets,3); assert.deepEqual(seen,['好界',2,3,4,5])
    renameSync(path,path+'.real'); symlinkSync(path+'.real',path,'file'); assert.equal(await poll(),false)
    symlinkSync(dirname(path),join(f.base,'link'),'junction')
    assert.equal(await tail.read(f.base,join(f.base,'link/test.jsonl.real'),()=>true,()=>{},()=>assert.fail()),false)
  } finally { f.clean() }
})

test('status bar tooltip localizes to Chinese from synced panel locale and persists across mounts until reset', async () => {
  const host = mockHost({results})
  let w = await mountWorker(worker,{host})
  try {
    await w.emit('agent.status.changed',{...status,state:'working',receivedAt:Date.now()})
    await read(w)
    await new Promise(r => setTimeout(r,140))
    const enCall = host.callsOf('statusBar.update').at(-1) as {tooltip?:string}
    assert.equal(enCall.tooltip,'Activity Trace · 1 working · 0 waiting')
    await w.request('trace.sync',{locale:'zh-CN'})
    const zhCall = host.callsOf('statusBar.update').at(-1) as {tooltip?:string}
    assert.equal(zhCall.tooltip,'活动追踪 · 1 工作中 · 0 等待操作')
  } finally { await w.deactivate() }
  w = await mountWorker(worker,{host})
  try {
    await read(w)
    const persisted = host.callsOf('statusBar.update').at(-1) as {tooltip?:string}
    assert.equal(persisted.tooltip,'活动追踪 · 0 工作中 · 0 等待操作')
    await w.request('trace.sync',{locale:'en-US'})
    assert.equal((host.callsOf('statusBar.update').at(-1) as {tooltip?:string}).tooltip,'Activity Trace · 0 working · 0 waiting')
    await w.request('trace.sync',{locale:'zh-CN'})
    await w.request('trace.reset')
    assert.equal(host.data().storage['locale.v1'],'zh-CN')
    assert.equal((host.callsOf('statusBar.update').at(-1) as {tooltip?:string}).tooltip,'活动追踪 · 0 工作中 · 0 等待操作')
  } finally { await w.deactivate() }
})

test('captures session and task titles from agents.list and status events, redacts secrets, and persists across checkpoints', async () => {
  const host = mockHost({results:{
    ...results,
    'agents.list':{agents:[
      {terminalId:null,agent:'antigravity',title:'排查 orca-activity-trace 显示',state:'done',stateStartedAt:1,sessionId:'s-a'},
      {terminalId:'t1',agent:'codex',title:'Fallback Title',task:{title:'Review token=secretValue'},state:'working',stateStartedAt:2,sessionId:'s-b'}
    ]}
  }})
  let w = await mountWorker(worker,{host})
  try {
    await w.hooks.fire('agent.tool.before',{...call,callId:'c-title-1'})
    await w.emit('agent.status.changed',{workspaceId:'w1',paneKey:'p-c',sessionId:'s-c',title:'Design Orca console layout',state:'working',receivedAt:3})
    const snap = await read(w)
    const sa = snap.streams.find(s => s.sessionId === 's-a')
    const sb = snap.streams.find(s => s.sessionId === 's-b')
    const sc = snap.streams.find(s => s.sessionId === 's-c')
    assert.equal(sa?.title,'排查 orca-activity-trace 显示')
    assert.equal(sb?.title,'Review token=***')
    assert.equal(sc?.title,'Design Orca console layout')
    assert(!JSON.stringify(snap).includes('secretValue'))
  } finally { await w.deactivate() }
  w = await mountWorker(worker,{host})
  try {
    const restored = await read(w)
    assert.equal(restored.streams.find(s => s.sessionId === 's-b')?.title,'Review token=***')
  } finally { await w.deactivate() }
})

test('reconciles idle or restored streams absent from agents.list into archived, and restores them if re-listed or active', async () => {
  const f = fixture(), host = mockHost({results:{
    ...results,
    'agents.list':{agents:[
      {terminalId:'t1',agent:'antigravity',title:'Kept chat',state:'done',stateStartedAt:1,sessionId:'kept'},
      {terminalId:'t2',agent:'pi',title:'Old chat',state:'done',stateStartedAt:2,sessionId:'removed'}
    ]}
  }})
  let {w,runtime} = await f.mount(host)
  try {
    await w.hooks.fire('agent.tool.before',{...call,workspaceId:'w1',terminalId:'t1',callId:'c-keep'})
    await w.hooks.fire('agent.tool.before',{...call,workspaceId:'w1',terminalId:'t2',callId:'c-rem'})
    await w.emit('agent.status.changed',{workspaceId:'w1',terminalId:'t1',sessionId:'kept',paneKey:'p-kept',state:'done',receivedAt:10})
    await w.emit('agent.status.changed',{workspaceId:'w1',terminalId:'t2',sessionId:'removed',paneKey:'p-rem',state:'done',receivedAt:10})
    let snap = await read(w)
    assert(!snap.streams.some(s => s.archived))
    // Simulate deleting the 'removed' session from Orca sidebar
    host.respond('agents.list',{agents:[{terminalId:'t1',agent:'antigravity',title:'Kept chat',state:'done',stateStartedAt:1,sessionId:'kept'}]})
    await runtime.reconcileHost()
    snap = await read(w)
    assert.equal(snap.streams.find(s => s.sessionId === 'kept')?.archived, undefined)
    assert.equal(snap.streams.find(s => s.sessionId === 'removed')?.archived, true)
    // Re-listing or a new active turn un-archives it
    host.respond('agents.list',{agents:[
      {terminalId:'t1',agent:'antigravity',title:'Kept chat',state:'done',stateStartedAt:1,sessionId:'kept'},
      {terminalId:'t2',agent:'pi',title:'Old chat',state:'done',stateStartedAt:2,sessionId:'removed'}
    ]})
    await runtime.reconcileHost()
    assert.equal((await read(w)).streams.find(s => s.sessionId === 'removed')?.archived, undefined)
    host.respond('agents.list',{agents:[{terminalId:'t1',agent:'antigravity',title:'Kept chat',state:'done',stateStartedAt:1,sessionId:'kept'}]})
    await runtime.reconcileHost()
    assert.equal((await read(w)).streams.find(s => s.sessionId === 'removed')?.archived, true)
  } finally { await w.deactivate() }
  ({w,runtime} = await f.mount(host))
  try {
    const reloaded = await read(w)
    assert.equal(reloaded.streams.find(s => s.sessionId === 'kept')?.archived, undefined)
    assert.equal(reloaded.streams.find(s => s.sessionId === 'removed')?.archived, true)
  } finally { await w.deactivate(); f.clean() }
})
