import { assert, test } from 'orca/testing'
import type { OrcaWorkerApi } from 'orca/worker'
import { defaults, type TraceDelta, type TraceSnapshot, type SyncResult } from '../core/model'
import { demoData } from '../worker/demo'
import { bytes, objects, TraceSync, OBJECT_LIMIT, POST_LIMIT, SYNC_LIMIT } from '../worker/sync'
import { PanelSync, applyDelta } from '../panel/sync'
import { checkpoint, Checkpoints, recover } from '../worker/checkpoint'
import { Collector } from '../worker/collector'

function assertStrictJson(value: unknown, path = 'root'): void {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return
  if (typeof value === 'number') { assert(Number.isFinite(value), `${path}: non-finite`); return }
  assert(value !== undefined && typeof value === 'object', `${path}: non-json`)
  if (Array.isArray(value)) value.forEach((item, i) => assertStrictJson(item, `${path}[${i}]`))
  else for (const [k, v] of Object.entries(value)) assertStrictJson(v, `${path}.${k}`)
}

function view() {
  return { demo: false, settings: defaults, streams: demoData().streams, health:{droppedEvents:0,truncated:false,storageError:false} }
}
function snapshot(result: SyncResult) {
  if (!('snapshot' in result)) throw Error('expected snapshot')
  return result.snapshot
}

test('sync: coalesce, increment across requests, remove streams and fall back on stale epoch', () => {
  let state = view()
  const posts: (TraceDelta | undefined)[] = []
  const server = new TraceSync(() => state, (_,d) => posts.push(d))
  const first = snapshot(server.sync())
  server.flush()
  state = {...state,streams:state.streams.slice(1)}
  server.mark(); server.mark(); server.flush()
  assert.equal(posts.length,2)
  const d = posts[1]!
  assert.equal(d.changed.length,0); assert.equal(d.base,first.revision)
  assert(bytes(d) <= POST_LIMIT)
  const next = applyDelta(first,d)!
  assert.equal(next.streams.length,2)
  assert.deepEqual(server.sync(first),{deltas:[d]})
  assert.deepEqual(server.sync(next),{deltas:[]})
  assert.deepEqual(snapshot(server.sync({epoch:'old',revision:1})),next)
  assert.equal(applyDelta(first,{...d,base:55}),undefined)
})
test('sparse delta updates a long stream and evicts its oldest step without retransmitting history', () => {
  const state = view(), stream = state.streams[0]
  stream.rows = Array.from({length:400},(_,i) => ({...stream.rows[0],id:String(i),summary:'界'.repeat(120)}))
  let next = state
  const posts: (TraceDelta | undefined)[] = []
  const server = new TraceSync(() => next, (_,d) => posts.push(d))
  server.flush()
  const first = snapshot(server.sync())
  const rows = [...stream.rows.slice(1),{...stream.rows[0],id:'400'}]
  next = {...state,streams:[{...stream,rows}]}
  server.mark(); server.flush()
  const d = posts[1]!
  assert.equal(d.changed[0].rows.length,1); assert(bytes(d) < POST_LIMIT)
  assert.deepEqual(applyDelta(first,d),snapshot(server.sync()))
})
test('UTF-8 budgets: large delta invalidates; huge snapshot trims history, including multibyte data', () => {
  const state = view(), s = state.streams[0]
  const posts: (TraceDelta | undefined)[] = []
  const server = new TraceSync(() => state, (_,d) => posts.push(d))
  s.rows = Array.from({length:400},(_,i) => ({ ...s.rows[0],start:i,id:String(i),summary:'界'.repeat(600) }))
  server.mark(); server.flush()
  assert.deepEqual(posts,[undefined]); assert.equal(bytes('中'),5)
  const result = server.sync()
  assert(bytes(result) <= SYNC_LIMIT)
  assert(snapshot(result).health.truncated)
  assert.equal(snapshot(result).streams[0].rows.at(-1)?.id,'399')
})
test('object budget: snapshots and deltas stay under the IPC object count limit', () => {
  const state = view(), s = state.streams[0]
  const changes = Array.from({length:25},(_,i) => ({file:`f${i}.ts`,added:1,removed:0}))
  s.rows = Array.from({length:400},(_,i) => ({ ...s.rows[0],start:i,id:String(i),summary:`s${i}`,changes }))
  const server = new TraceSync(() => state, () => {})
  const result = server.sync()
  assert(bytes(result) <= SYNC_LIMIT)
  assert(objects(result) <= OBJECT_LIMIT)
  assert(snapshot(result).health.truncated)
})
test('panel: buffer posts during first pull; ignore duplicates and repair a missing revision', async () => {
  const base = { ...view(), epoch:'e',revision:1 }
  const posts: TraceSnapshot[] = []
  let resolve!: (result: SyncResult) => void
  const client = new PanelSync(() => new Promise(r => { resolve = r }),s => posts.push(s),() => assert.fail())
  const d = { ...base, base:1,revision:2,order:[],changed:[] }
  const first = client.pull()
  client.delta(d); resolve({snapshot:base}); await first
  assert.equal(posts.at(-1)?.revision,2)
  client.delta(d); assert.equal(posts.length,1)
  client.delta({...d,base:3,revision:4})
  resolve({snapshot:{...base,revision:4}}); await Promise.resolve()
  assert.equal(posts.at(-1)?.revision,4)
})
test('invalidate while syncing queues a second pull, even across a worker restart', async () => {
  const shown: string[] = []
  let calls = 0
  const client = new PanelSync(async () => ({snapshot: {...view(),epoch:`worker-${++calls}`,revision:1}}),
    s => shown.push(s.epoch), () => assert.fail())
  const first = client.pull()
  void client.pull(); void client.pull()
  await first
  assert.deepEqual(shown,['worker-1','worker-2'])
})
test('panel sync absorbs a single transient pull error before reporting failure', async () => {
  let calls = 0, failures = 0
  const snaps: TraceSnapshot[] = []
  const client = new PanelSync(async () => {
    calls++
    if (calls === 1) throw new Error('unavailable')
    return { snapshot: { ...view(), epoch: 'ok', revision: 1 } }
  }, s => snaps.push(s), () => { failures++ })
  await client.pull()
  assert.equal(failures, 0); assert.equal(snaps.length, 0)
  await new Promise(r => setTimeout(r, 550))
  assert.equal(failures, 0); assert.equal(snaps.length, 1)
  assert.equal(snaps[0].epoch, 'ok')
})
test('checkpoint: newest 150 masked rows only, recovery never asserts success for unfinished calls', () => {
  const s = view().streams[0]
  s.rows = Array.from({length:400},(_,i) => ({...s.rows.at(-1)!,start:i,id:String(i),summary:'TOKEN=doNotPersist',input:'rawValue'}))
  const data = checkpoint([s])
  assert.equal(data.streams[0].rows.length,150)
  assert.equal(data.streams[0].rows[0].id,'250')
  assert(!JSON.stringify(data).includes('doNotPersist')); assert(!JSON.stringify(data).includes('rawValue'))
  assert.equal(recover(data)[0].rows.at(-1)?.status,'unknown')
  assertStrictJson(recover(data))
  assertStrictJson(new TraceSync(() => ({ settings: defaults, demo: false, streams: recover(data), health: { droppedEvents: 0, truncated: false, storageError: false } }), () => {}).sync())
  assert.equal(recover({version:2}).length,0)
  for (const row of s.rows) row.changes = [{file:'文件名'.repeat(200),added:1,removed:1}]
  assert(bytes(checkpoint([s])) < 128*1024)
})
test('checkpoint: reset is serialized after the previous write', async () => {
  const actions: string[] = []
  const storage = {
    async set() { actions.push('start'); await new Promise(r => setTimeout(r,5)); actions.push('end') },
    async delete() { actions.push('delete') }
  } as unknown as OrcaWorkerApi['storage']
  const c = new Checkpoints(storage,failed => assert(!failed))
  void c.save(view().streams); await c.save([])
  assert.deepEqual(actions,['start','end','delete'])
})
test('collector: synchronous enqueue, priority retention, ordered drain and exact drop count', async () => {
  const seen: string[] = []
  const queue = new Collector<string>(s => seen.push(s),3)
  queue.push('first'); queue.push('done',true); queue.push('second'); queue.push('status',true); queue.push('after',true); queue.push('third')
  assert.equal(seen.length,0)
  await queue.idle()
  assert.deepEqual(seen,['done','status','after']); assert.equal(queue.droppedEvents,3)
})
