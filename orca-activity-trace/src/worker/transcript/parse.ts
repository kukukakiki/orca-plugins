import { classifyOutcome, mask } from '../../core/classify'

export type Provider = 'agy' | 'cc' | 'codex' | 'pi'
type Fields = Record<string, unknown>
type Call = { callId: string; id?: string }
export type TranscriptEvent = { at: number; turn: string } & (
  | { kind: 'model'; model: string }
  | { kind: 'title'; title: string }
  | { kind: 'think'; id: string; note: string; order: number }
  | (Call & { kind: 'call'; tool: string; input: unknown; order: number })
  | (Call & { kind: 'result'; start?: number; exitCode?: number; preview: string; status: 'completed' | 'failed' | 'canceled' }))

function object(value: unknown): Fields { return value && typeof value === 'object' ? value as Fields : {} }
function list(value: unknown): Fields[] { return Array.isArray(value) ? value.map(object) : [] }
function str(value: unknown) { return typeof value === 'string' ? value : '' }
function text(value: unknown): string {
  if (Array.isArray(value)) return value.map(v => str(v) || str(object(v).text)).filter(Boolean).join('\n')
  return str(value) || str(object(value).text)
}
function cleanPromptTitle(raw: string): string {
  const req = /<USER_REQUEST>\s*([\s\S]*?)\s*<\/USER_REQUEST>/i.exec(raw)
  const s = (req ? req[1] : raw)
    .replace(/<(?:CONTEXT_SUMMARY|ADDITIONAL_METADATA|SYSTEM_MESSAGE|INSTRUCTIONS|environment_context)>[\s\S]*?<\/(?:CONTEXT_SUMMARY|ADDITIONAL_METADATA|SYSTEM_MESSAGE|INSTRUCTIONS|environment_context)>/gi, ' ')
    .replace(/<\/?[A-Z_]+>/g, ' ')
    .replace(/\[Image #\d+\]/gi, ' ')
    .replace(/<image\b[^>]*>?/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  if (!s || /^# AGENTS\.md\b|^<(?:turn_aborted|command-message|local-command)/i.test(s) || /^──── From: /i.test(s)) return ''
  return mask(s).slice(0, 80)
}
function timestamp(value: unknown) {
  const time = typeof value === 'number' ? value : Date.parse(str(value))
  return Number.isFinite(time) ? time : undefined
}
function json(value: unknown) {
  if (typeof value === 'string') try { return JSON.parse(value) as unknown } catch { /* plain text or patch */ }
  return value
}
function unquoteArg(value: unknown) {
  const decoded = str(value).startsWith('"') ? json(value) : undefined
  return typeof decoded === 'string' ? decoded : value
}
// Match approval decisions, not e.g. a shell's "Permission denied" or a
// successful grep which happens to print a line containing "rejected".
const DENIED = /(?:doesn['’]t|does not) want to proceed|(?:rejected|denied|cancelled|canceled) by (?:the )?user|\buser (?:has )?(?:rejected|denied|declined|cancelled|canceled)\b|permission to use [^\n]{1,300} (?:was )?denied|tool use was rejected|request interrupted by user/i

export class TranscriptParser {
  private turn: string
  private pending: string[] = []
  private skipped = 0
  private order = 0
  private hasTitle = false
  constructor(private provider: Provider, private sid: string, private fallback: number) {
    this.turn = `${provider}:${sid}:initial`
  }
  parse(value: unknown, offset: number, emit: (e: TranscriptEvent) => void) {
    const row = object(value), msg = object(row.message), p = object(row.payload)
    const prefix = `${this.provider}:${this.sid}`
    const at = timestamp(row.timestamp ?? row.created_at ?? msg.timestamp) ?? this.fallback
    const boundary = () => { this.turn = `${prefix}:turn:${offset}` }
    const emitModel = (value: unknown) => {
      const model = mask(str(value).trim()).replace(/\s+/g, ' ').slice(0, 64)
      if (model) emit({ kind: 'model', turn: this.turn, at, model })
    }
    const emitTitle = (raw: string) => {
      if (this.hasTitle) return
      const title = cleanPromptTitle(raw)
      if (title) { this.hasTitle = true; emit({ kind: 'title', turn: this.turn, at, title }) }
    }
    const think = (id: string, content: string) => {
      const note = mask(content.trim())
      if (note) emit({ kind: 'think', turn: this.turn, at, id, note, order: ++this.order })
    }
    const call = (key: unknown, name: unknown, input: unknown, id?: string) => {
      const callId = str(key), tool = str(name)
      if (callId && tool) emit({ kind: 'call', turn: this.turn, at, callId, tool, input, id, order: ++this.order })
    }
    const result = (key: unknown, data: Fields, body: string, id?: string) => {
      const callId = str(key)
      if (!callId) return
      const agy = this.provider === 'agy'
      const outSep = agy ? body.search(/\r?\n(?:Command output:|No output from the command\.)/i) : -1
      const header = agy ? (outSep >= 0 ? body.slice(0, outSep) : body.slice(0, 512)) : ''
      const start = timestamp(/^Created At:\s*(\S+)/im.exec(header)?.[1])
      const end = timestamp(/^Completed At:\s*(\S+)/im.exec(header)?.[1]) ?? (agy ? timestamp(row.created_at) : undefined) ?? at
      const code = data.exit_code ?? data.exitCode ?? object(data.metadata).exit_code ?? object(data.details).exitCode
      const match = agy
        ? /\b(?:command|process) exited with code\s+(-?\d+)\b/i.exec(header)
        : this.provider === 'codex'
          ? /(?:\b(?:command|process) exited with code\s+|(?:^|\n)\s*exit[ _]code[:= ]+)(-?\d+)\b/i.exec(body)
          : null
      const exitCode = typeof code === 'number' && Number.isInteger(code) ? code : match ? Number(match[1]) : undefined
      const outcome = classifyOutcome(data)
      const agyStatus = str(data.status).toUpperCase()
      const denied = !agy && (outcome === 'canceled' || data.denied === true || data.status === 'denied' ||
        ((data.is_error === true || data.isError === true) && DENIED.test(body)) ||
        (this.provider === 'codex' && /^(?:user (?:rejected|denied)|rejected by user|aborted by user)/i.test(body.trimStart())))
      const canceled = agy ? (agyStatus === 'CANCELLED' || agyStatus === 'CANCELED') : denied
      const failed = outcome === 'failed' || (exitCode !== undefined && exitCode !== 0) ||
        (agy && (agyStatus === 'ERROR' || agyStatus === 'FAILED' || /^Encountered error in (?:tool|step) execution/im.test(header))) ||
        (this.provider === 'codex' && /^(?:error:|failed to |execution error|tool call error|apply_patch verification failed)/i.test(body.trimStart()))
      const output = agy ? body.trimStart().replace(/^(?:(?:Created|Completed) At:[^\n]*\n){1,2}/i, '') : body
      const preview = mask((str(data.error) || str(object(data.error).message) || str(data.error_message) || str(data.stderr) || output).trim())
      emit({ kind: 'result', turn: this.turn, at: end, start, callId, id, exitCode, preview,
        status: canceled ? 'canceled' : failed ? 'failed' : 'completed' })
    }

    if (this.provider === 'agy') {
      if (row.type === 'USER_INPUT') { boundary(); emitTitle(text(row.content)) }
      if (row.type === 'PLANNER_RESPONSE') {
        const index = typeof row.step_index === 'number' || /^\d{1,20}$/.test(str(row.step_index)) ? row.step_index : `@${offset}`
        const step = `${prefix}:s${index}`
        think(`${step}:think`, str(row.thinking))
        list(row.tool_calls).forEach((block, i) => {
          const id = `${step}:tc${i}`
          const input = Object.fromEntries(Object.entries(object(block.args)).map(([k,v]) => [k, unquoteArg(v)]))
          call(id, block.name, input, id)
          this.pending.push(id)
          // Evicted rows still consume their own GENERIC records.
          if (this.pending.length > 400) { this.pending.shift(); this.skipped++ }
        })
      }
      if (row.type === 'GENERIC' && row.source === 'MODEL') {
        if (this.skipped) { this.skipped--; return }
        const id = this.pending.shift()
        if (id) result(id, row, text(row.content), id)
      }
    } else if (this.provider === 'codex') {
      if (row.type === 'event_msg' && p.type === 'task_started') boundary()
      if (row.type === 'event_msg' && p.type === 'user_message') emitTitle(str(p.message))
      if (row.type === 'turn_context') emitModel(p.model)
      if (row.type !== 'response_item') return
      if (p.type === 'message' && p.role === 'user') emitTitle(text(p.content))
      if (p.type === 'reasoning') think(`${prefix}:${str(p.id).slice(0,160) || `@${offset}`}:think`, text(p.summary))
      if (p.type === 'function_call' || p.type === 'custom_tool_call') call(p.call_id, p.name, json(p.arguments ?? p.input))
      if (p.type === 'function_call_output' || p.type === 'custom_tool_call_output') {
        const output = json(p.output), data = object(output)
        result(p.call_id, { ...p, ...data }, text(data.output ?? data.content ?? output) || text(p.output))
      }
    } else {
      const claude = this.provider === 'cc'
      if (!claude && row.type === 'model_change') { emitModel(row.modelId); return }
      if (!claude && row.type !== 'message') return
      const role = claude ? row.type : msg.role, blocks = list(msg.content)
      if (role === 'user') {
        const results = blocks.filter(b => b.type === 'tool_result')
        if (!results.length) { boundary(); emitTitle(text(msg.content)) }
        for (const b of results) result(b.tool_use_id, b, text(b.content))
      } else if (role === 'assistant') {
        emitModel(msg.model)
        const msgId = (str(msg.id) || str(row.uuid) || str(row.id) || `@${offset}`).slice(0,160)
        blocks.forEach((b, i) => {
          if (b.type === 'thinking') think(`${prefix}:${msgId}:b${i}`, str(b.thinking))
          if (b.type === (claude ? 'tool_use' : 'toolCall')) call(b.id, b.name, claude ? b.input : b.arguments)
        })
      } else if (!claude && role === 'toolResult') result(msg.toolCallId, msg, text(msg.content))
    }
  }
}
