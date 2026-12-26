import { assert, test } from 'orca/testing'
import { classify, classifyOutcome, describeTool, extractDiff, mask } from '../core/classify'
import { diffBlocks } from '../core/diffstat'
import { fold, summarize } from '../core/fold'
import { defaults, type Activity } from '../core/model'
import { formatDuration } from '../core/timing'

test('classify: native, MCP and agent aliases cover all 16 looks', () => {
  assert.deepEqual(['Think','Read','LS','apply_patch','write_file','functions.exec_command','Grep','WebSearch','browser_click','Task','TodoWrite','AskUserQuestion','mcp__db__query','mcp__orca__list','Skill','Mystery'].map(classify),
    ['think','read','list','edit','write','shell','search','web','browser','agent','plan','ask','mcp','orca','skill','other'])
})
test('mask: bound scans and redact commands, headers, keys, URLs and incomplete quotes', () => {
  for (const text of ['--token danger', '+API_KEY=danger', 'mysql -pdanger', 'redis-cli -a danger', 'API_KEY=danger', 'https://user:danger@example.org', '{"password":"danger with spaces"}', 'Authorization: Bearer danger', 'ghp_danger123456789', 'sk-danger123', 'cookie: a=danger', '-----BEGIN RSA PRIVATE KEY-----\ndanger', 'DB_PASSWORD="danger' + 'a'.repeat(9000)]) {
    assert(!mask(text).includes('danger'), text.slice(0,40))
  }
  assert.equal(mask('x'.repeat(100000)).length,4096)
  assert.equal(describeTool('Read',{path:'/tmp/a.ts'}).summary,'/tmp/a.ts')
})
test('outcome: explicit errors override positive flags, text and missing output are not green', () => {
  for (const o of [undefined, 'success', {stdout:'ok'}, {}, { exitCode: '0' }, { exitCode:'1', ok:true }]) assert.equal(classifyOutcome(o),'unknown')
  for (const o of [{exitCode:1},{error:'bad',ok:true},{denied:true},{isError:true},{success:false}]) assert.equal(classifyOutcome(o),'failed')
  assert.equal(classifyOutcome({cancelled:true,error:true}),'canceled')
  assert.equal(classifyOutcome({exitCode:0}),'completed')
})
test('edits count changed lines only; writes need creation or an actual baseline', () => {
  const result = extractDiff({file_path:'x',old_string:'a\r\nb\r\nc\r\n',new_string:'d\nb\ne\nf\n'})
  assert.deepEqual(result.changes,[{file:'x',added:3,removed:2}])
  assert.equal(result.diff,'-a\n+d\n-c\n+e\n+f')
  assert.equal(extractDiff({path:'x',content:'a\nb\n'}).uncounted,1)
  assert.equal(extractDiff({path:'x',content:'a\nb\n'},{created:true}).changes[0].added,2)
  assert.equal(extractDiff({path:'x',oldText:'a\n'.repeat(1000),newText:'b\n'.repeat(1000)}).uncounted,1)
})
test('patch: separate paths, deletion without content, unified hunk length and truncation', () => {
  const patch = '*** Begin Patch\n*** Update File: x\n@@\n-old\n+new\n*** Add File: y\n+a\n+b\n*** Delete File: z\n*** End Patch'
  const result = extractDiff({patch})
  assert.equal(result.uncounted,1)
  assert.deepEqual(result.changes,[{file:'x',added:1,removed:1},{file:'y',added:2,removed:0}])
  assert.equal(extractDiff(patch.slice(0,-8)).changes.length,0)
  const diff = '--- a/x\n+++ b/x\n@@ -1,2 +1,3 @@\n a\n-b\n+b1\n+b2'
  assert.deepEqual(extractDiff({diff}).changes,[{file:'x',added:2,removed:1}])
  assert.equal(extractDiff({diff:diff.slice(0,-4)}).uncounted,1)
})
test('diffstat: exactly five cells, sparse, mixed and skewed', () => {
  assert.deepEqual(diffBlocks(2,1),['add','add','remove','none','none'])
  assert.deepEqual(diffBlocks(1,100),['add','remove','remove','remove','remove'])
  assert.deepEqual(diffBlocks(100,1),['add','add','add','add','remove'])
  assert.deepEqual(diffBlocks(NaN,-1),Array(5).fill('none'))
})
function row(id: string,status: Activity['status'] = 'completed'): Activity {
  return { id, turn:'t', look:'shell', tool:'Bash', summary:id, start:100, end:500, status }
}
test('fold: keep all live, failed and two settled steps; never collapse just one earlier step', () => {
  const rows = [row('a'),row('b','asking'),row('c','running'),row('d','failed'),row('e'),row('f'),row('g')]
  const segment = { id:'t', ended:false, rows }
  assert.deepEqual(fold(segment,defaults).visible.map(r => r.id),['b','c','d','f','g'])
  assert.equal(fold(segment,defaults,true).visible.length,7)
  assert.equal(fold({...segment,rows:rows.slice(1)},defaults).group.length,0)
  assert.equal(fold(segment,{...defaults,fold:false}).visible.length,7)
})
test('fold: failed segments open by default; concurrent work uses span and failed changes are ignored', () => {
  const change = {file:'src/x',added:3,removed:2}
  const rows = [{...row('a'),changes:[change]}, {...row('b'),start:200,end:600,changes:[change]}, {...row('f','failed'),changes:[change]}]
  const seg = {id:'t',rows,ended:true}
  assert.equal(fold(seg,defaults).open,true)
  assert.equal(fold(seg,{...defaults,foldFailed:true}).visible.length,0)
  assert.equal(fold({...seg,rows:rows.slice(0,2)},defaults).visible.length,0)
  const sums = summarize(rows,1000)
  assert.equal(sums.duration,500); assert.equal(sums.added,6); assert.equal(sums.files.length,1)
  assert.equal(sums.commands[0].id,'f')
  assert.equal(summarize([{id:'u',turn:'t',look:'list',tool:'LS',summary:'x',start:100,end:null,status:'unknown'}],1000).duration,0)
  assert.equal(formatDuration(40),'40ms'); assert.equal(formatDuration(2750),'2.7s'); assert.equal(formatDuration(65100,'zh-CN'),'1分 5秒')
})
