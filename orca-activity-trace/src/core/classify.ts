import type { ActivityDetail, ActivityStatus, Change, LookKey } from './model'

const categories: [LookKey, RegExp][] = [
  ['browser', /^(?:mcp(?:playwright|browser|orcaBrowser)|browser|playwright)/i],
  ['orca', /^(?:mcporca|orca)/], ['mcp', /^mcp/],
  ['think', /^(think|thinking|reasoning|reason|analysis|sequentialthinking)$/],
  ['read', /^(read|readfiles?|openfile|viewfile|notebookread|viewimage|readimage)$/],
  ['list', /^(ls|list|listfiles|listdir|listdirectory|tree|glob)$/],
  ['edit', /^(edit|editfile|multiedit|notebookedit|patch|applypatch|replace|strreplace|replaceinfile|(?:multi)?replacefilecontent)$/],
  ['write', /^(write|writefile|writetofile|createfile|savefile)$/],
  ['shell', /^(bash|bashoutput|killbash|killshell|powershell|shell|shellcommand|runshellcommand|exec|execcommand|localshell|runcommand|terminal|writestdin)$/],
  ['search', /^(find|findfiles|findbyname|grep|grepsearch|rg|search|searchfiles|codesearch|filesearch|ripgrep)$/],
  ['web', /^(web|websearch|webfetch|fetch|fetchurl|httpget)$/],
  ['agent', /^(agent|subagent|task|spawnagent|waitagent|closeagent|sendmessage|taskstop|workflow)$/],
  ['plan', /^(?:todo|plan|updateplan|enterplan|exitplan|taskcreate|taskupdate)/],
  ['ask', /^(ask|askuser|askuserquestion|requestuserinput|question|approval)$/],
  ['skill', /^(skill|useskill|loadskill|invokeskill)$/]
]
export function classify(tool: string): LookKey {
  const key = tool.slice(0, 160).toLowerCase().replace(/^functions\./, '').replace(/[_.:\s-]/g, '')
  return categories.find(([, re]) => re.test(key))?.[0] ?? 'other'
}

// Bound *before* every scan. Quoted values may be cut off at the boundary.
const assignment = /((?:^|[+\s?&;,{("'])[-\w.]{0,60}(?:password|passwd|pass|pwd|secret|token|api[-_]?key|access[-_]?key|private[-_]?key|credentials?|cookie|auth|signature|sig|key)["']?\s*[:=]\s*|--(?:password|passwd|token|secret|api-key|auth-token|access-token)\s+)(?:"(?:[^"\\]|\\.)*"?|'[^']*'?|[^\s&;,"')}]*)/gi
export function mask(text: string): string {
  let value = text.slice(0, 4096)
  if (/\b(?:mysql|mysqldump|login|sshpass|mariadb)\b/i.test(value)) value = value.replace(/(\s-p\s*)(?:"[^"]*"?|'[^']*'?|\S+)/g, '$1***')
  if (/\bredis-cli\b/i.test(value)) value = value.replace(/(\s-a\s+)\S+/g, '$1***')
  return value.replace(/-----BEGIN [A-Z ]{0,48}PRIVATE KEY-----[\s\S]*/g, '[private key]')
    .replace(/(\b(?:bearer|basic|token)\s+)[^\s"',;]+/gi, '$1***')
    .replace(/(\baws\s+configure\s+set\s+\S+\s+)\S+/gi, '$1***')
    .replace(/(\b(?:authorization|cookie|set-cookie)\s*:\s*)[^\r\n]+/gi, '$1***')
    .replace(/\b(?:sk-|[sr]k_(?:live|test)_|gh[pousr]_|github_pat_|xox[abprs]-|AKIA|ASIA|AIza|glpat-|npm_|dckr_pat_|hf_)[\w-]{6,}/g, '***')
    .replace(/\beyJ[\w-]+\.[\w-]+\.[\w-]+/g, '***')
    .replace(/(\/\/)[^\s/@]+@/g, '$1***@')
    .replace(/(hooks\.slack\.com\/services\/|discord\.com\/api\/webhooks\/)[^\s"']+/gi, '$1***')
    .replace(/(\s(?:-u|--user)\s+)[^\s]+/g, '$1***')
    .replace(assignment, '$1***').slice(0, 4096)
}

type Fields = Record<string, unknown>
function fields(x: unknown): Fields { return x && typeof x === 'object' ? x as Fields : {} }
function str(...values: unknown[]): string | undefined { return values.find((x): x is string => typeof x === 'string') }
function exit(o: Fields): number | undefined {
  const code = o.exitCode ?? o.exit_code
  return typeof code === 'number' && Number.isInteger(code) ? code : undefined
}
export function classifyOutcome(output: unknown): ActivityStatus {
  const o = fields(output), code = exit(o)
  if (o.cancelled || o.canceled || o.status === 'cancelled' || o.status === 'canceled') return 'canceled'
  if (o.denied || o.error || o.isError || o.is_error || o.success === false || o.ok === false ||
      o.status === 'failed' || o.status === 'denied' || o.status === 'error' || (code !== undefined && code !== 0)) return 'failed'
  if (code === undefined && ('exitCode' in o || 'exit_code' in o)) return 'unknown'
  if (code === 0 || o.success === true || o.ok === true || o.isError === false || o.is_error === false || o.status === 'completed' || o.status === 'success') return 'completed'
  return 'unknown'
}

export type Diff = { changes: Change[]; uncounted: number; diff?: string }
const missing = (): Diff => ({ changes: [], uncounted: 1 })
function lines(text: string): string[] {
  if (!text) return []
  return text.replace(/\r\n/g, '\n').replace(/\n$/, '').split('\n')
}
// Exact bounded LCS: a shared middle line isn't a deletion followed by an addition.
function compare(file: string, before: string, after: string): Diff {
  if (before.length + after.length > 65536) return missing()
  const a = lines(before), b = lines(after), n = a.length, m = b.length
  if ((n + 1) * (m + 1) > 250000) return missing()
  const dp = new Uint32Array((n + 1) * (m + 1)), stride = m + 1
  for (let i = n - 1; i >= 0; --i) for (let j = m - 1; j >= 0; --j) {
    const p = i * stride + j
    dp[p] = a[i] === b[j] ? 1 + dp[p + stride + 1] : Math.max(dp[p + stride], dp[p + 1])
  }
  const out: string[] = []
  for (let i = 0, j = 0; i < n || j < m;) {
    const p = i * stride + j
    if (i < n && j < m && a[i] === b[j]) { i++; j++ }
    else if (j === m || (i < n && dp[p + stride] >= dp[p + 1])) out.push('-' + a[i++])
    else out.push('+' + b[j++])
  }
  const changes = out.length ? [{ file, added: m - dp[0], removed: n - dp[0] }] : []
  return { changes, uncounted: 0, diff: mask(out.join('\n')) }
}

function patchStats(text: string, path: string): Diff {
  if (text.length > 65536) return missing()
  const body = lines(text), codex = body[0] === '*** Begin Patch'
  if (codex && body.pop() !== '*** End Patch') return missing()
  const changes: Change[] = []
  let current: Change | undefined, uncounted = 0, hunk = false
  let left = 0, right = 0
  for (let i = codex ? 1 : 0; i < body.length; i++) {
    const line = body[i]
    if (!codex && !left && !right && line.startsWith('--- ') && body[i + 1]?.startsWith('+++ ')) {
      const target = body[++i].slice(4).split('\t')[0]
      path = target === '/dev/null' ? line.slice(4).split('\t')[0].replace(/^a\//, '') : target.replace(/^b\//, '')
      current = undefined
      continue
    }
    const header = codex && /^\*\*\* (Add|Update|Delete) File: (.+)$/.exec(line)
    if (header) {
      if (header[1] === 'Delete') { uncounted++; current = undefined; continue }
      current = { file: mask(header[2]), added: 0, removed: 0 }
      changes.push(current)
    } else if (codex && (line.startsWith('@@') || line === '*** End of File')) continue
    else if (codex && current && line.startsWith('*** Move to: ')) current.file = mask(line.slice(13))
    else if (!codex && line.startsWith('@@')) {
      const range = /^@@ -\d+(?:,(\d+))? \+\d+(?:,(\d+))? @@/.exec(line)
      if (!range || left || right || !path) return missing()
      left = Number(range[1] ?? 1); right = Number(range[2] ?? 1); hunk = true
      if (!current) { current = { file: mask(path), added: 0, removed: 0 }; changes.push(current) }
    } else if (!codex && (/^(diff --git |index |new file mode |deleted file mode |\\ No newline)/.test(line))) continue
    else if (!current || !/^[+ -]/.test(line)) return missing()
    else {
      if (line[0] === '+') current.added++
      if (line[0] === '-') current.removed++
      if (!codex) {
        if (line[0] !== '+') left--
        if (line[0] !== '-') right--
        if (left < 0 || right < 0) return missing()
      }
    }
    if (changes.length > 64) return missing()
  }
  if ((!codex && (!hunk || left || right || !current)) || (!changes.length && !uncounted)) return missing()
  if (changes.some(c => !c.added && !c.removed)) return missing()
  return { changes, uncounted, diff: mask(text) }
}

function fileOf(i: Fields): string { return mask(str(i.file_path, i.filePath, i.path, i.notebook_path, i.file, i.Path, i.AbsolutePath, i.DirectoryPath, i.TargetFile, i.SearchPath) ?? '') }
export function extractDiff(input: unknown, output?: unknown): Diff {
  const i = fields(input), o = fields(output), path = fileOf(i) || fileOf(o)
  const patch = str(o.diff, o.patch, i.patch, i.patchText, i.diff, i.input, input)
  if (o.truncated || i.truncated || i.replace_all || i.replaceAll) return missing()
  if (patch !== undefined) return patchStats(patch, path)
  if (!path) return missing()
  const edits = Array.isArray(i.edits) ? i.edits : [i]
  if (!edits.length || edits.length > 32) return missing()
  const result: Diff = { changes: [], uncounted: 0 }
  for (const edit of edits) {
    const e = fields(edit)
    const old = str(e.old_string, e.oldString, e.oldText, e.old_content, e.oldContent, o.oldContent, o.originalFile,
      o.created === true || i.create === true || i.isNewFile === true || o.type === 'create' ? '' : undefined)
    const next = str(e.new_string, e.newString, e.newText, e.new_content, e.newContent, e.content, o.newContent)
    if (old === undefined || next === undefined || e.replace_all || e.replaceAll) { result.uncounted++; continue }
    const part = compare(path, old, next)
    result.changes.push(...part.changes); result.uncounted += part.uncounted
    if (part.diff) result.diff = [result.diff, part.diff].filter(Boolean).join('\n').slice(0, 4096)
  }
  return result
}

export function describeTool(tool: string, input: unknown, output?: unknown) {
  const look = classify(tool), i = fields(input), o = fields(output)
  const argv = Array.isArray(i.command) ? i.command.slice(0, 64).map(arg => str(arg)?.slice(0, 4096) ?? '').join(' ') : undefined
  const command = mask(str(i.command, i.cmd, i.CommandLine, argv, look === 'shell' ? input : null) ?? '')
  const path = fileOf(i)
  const detail: ActivityDetail = {}
  if (command) detail.command = command
  if (path) detail.path = path
  const error = str(o.error, fields(o.error).message, o.denied, o.stderr, o.message)
  if (classifyOutcome(o) === 'failed' && error) detail.error = mask(error)
  const diff = look === 'edit' || look === 'write' ? extractDiff(input, output) : undefined
  if (diff?.diff) detail.diff = diff.diff
  if (!path && diff?.changes.length) detail.path = diff.changes.map(c => c.file).join('\n').slice(0, 4096)
  const title = command || str(i.pattern, i.query, i.Pattern, i.Query) || path || diff?.changes[0]?.file || str(i.url, i.description, i.skill) || tool
  return { look, summary: mask(title).replace(/\s+/g, ' ').trim().slice(0, 140), detail, diff, exitCode: exit(o) }
}
