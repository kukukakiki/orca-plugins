import { promises as fs } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { env, platform } from 'node:process'
import type { TraceStore } from '../store'
import { TranscriptParser, type Provider } from './parse'
import { directory, JsonlTail } from './tail'

export type TranscriptRoots = { orca: string; claude: string; codex: string; piSessions: string }
export function roots(): TranscriptRoots {
  const home = homedir()
  const orca = platform === 'darwin' ? join(home, 'Library/Application Support/orca') :
    platform === 'win32' ? join(env.APPDATA || join(home, 'AppData/Roaming'), 'Orca') : join(home, '.config/Orca')
  return {
    orca: env.ORCA_USER_DATA_PATH || orca,
    claude: env.CLAUDE_CONFIG_DIR || join(home, '.claude'),
    codex: env.CODEX_HOME || join(home, '.codex'),
    piSessions: env.PI_CODING_AGENT_SESSION_DIR || join(env.PI_CODING_AGENT_DIR || join(home, '.pi/agent'), 'sessions')
  }
}
function provider(agent: string): Provider | undefined {
  switch (agent.toLowerCase().replace(/[ _-]/g, '')) {
    case 'antigravity': return 'agy'
    case 'claude': case 'claudecode': return 'cc'
    case 'codex': case 'codexcli': return 'codex'
    case 'pi': case 'picodingagent': return 'pi'
  }
}
function isPiPath(kind: Provider, sid: string) {
  return kind === 'pi' && (sid.includes('/') || sid.includes('\\') || sid.endsWith('.jsonl'))
}
function parserId(kind: Provider, sid: string) {
  if (!isPiPath(kind, sid)) return sid
  return (sid.split(/[\\/]/).pop() || sid).replace(/\.jsonl$/i, '').slice(-64) || 'pi'
}
function spaceHex(pane: string) {
  return /^structured-agent-session-[^:]+:([\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12})$/i.exec(pane)?.[1].replace(/-/g, '')
}

function maskUuidV4(hex: string) {
  const lower = hex.toLowerCase()
  const variant = ((Number.parseInt(lower[16], 16) & 0x3) | 0x8).toString(16)
  return `${lower.slice(0, 12)}4${lower.slice(13, 16)}${variant}${lower.slice(17)}`
}

// Never recurse above the provider-specific root. Prefer recent YYYY/MM/DD
// directories for Codex. Bound both breadth and depth even on a cache miss.
async function locate(kind: Provider, base: string, sid: string, space: string | undefined, active: () => boolean) {
  const agyPath = (dir: string) => join(dir, 'brain', sid, '.system_generated/logs/transcript.jsonl')
  const root = join(base, kind === 'agy' ? 'agy-sessions' : kind === 'cc' ? 'projects' : kind === 'codex' ? 'sessions' : '.')
  if (kind === 'agy' && space) {
    const target = space.toLowerCase()
    const direct = agyPath(join(root, target))
    if (directory(base, dirname(direct)) && (await fs.lstat(direct).catch(() => null))?.isFile()) return direct
    // Orca clamps the 32-hex workspace hash into UUIDv4 version/variant bits in paneKey.
    if (/^[\da-f]{12}4[\da-f]{3}[89ab][\da-f]{15}$/.test(target) && directory(base, root)) {
      try {
        for await (const entry of await fs.opendir(root)) {
          if (!active()) return
          if (entry.isSymbolicLink() || !entry.isDirectory()) continue
          const hex = entry.name.toLowerCase()
          if (!/^[\da-f]{32}$/.test(hex) || maskUuidV4(hex) !== target) continue
          const candidate = agyPath(join(root, entry.name))
          if (directory(base, dirname(candidate)) && (await fs.lstat(candidate).catch(() => null))?.isFile()) return candidate
        }
      } catch { return }
    }
    return
  }
  if (isPiPath(kind, sid)) {
    const candidate = resolve(base, sid)
    if (candidate.endsWith('.jsonl') && directory(base, dirname(candidate)) &&
        (await fs.lstat(candidate).catch(() => null))?.isFile()) return candidate
    return
  }
  let dirs = 1024, entries = 32768
  async function search(dir: string, depth: number): Promise<string | undefined> {
    if (!active() || --dirs < 0 || !directory(base, dir)) return
    const children: string[] = []
    try {
      for await (const entry of await fs.opendir(dir)) {
        if (!active() || --entries < 0) return
        const { name } = entry
        if (entry.isSymbolicLink()) continue
        if (entry.isDirectory()) {
          const child = join(dir, name)
          if (kind === 'agy' || kind === 'cc') {
            const candidate = kind === 'agy' ? agyPath(child) : join(child, `${sid}.jsonl`)
            if (!directory(base, dirname(candidate))) continue
            const stat = await fs.lstat(candidate).catch(() => null)
            if (stat?.isFile()) return candidate
          } else if (depth > 0) children.push(child)
        } else if (entry.isFile() && (kind === 'codex' ? name.startsWith('rollout-') && name.endsWith(`-${sid}.jsonl`) :
          kind === 'pi' && name.endsWith(`_${sid}.jsonl`))) return join(dir, name)
      }
    } catch { return }
    for (const child of children.sort().reverse()) {
      if (!active() || dirs <= 0 || entries <= 0) break
      const found = await search(child, depth - 1)
      if (found) return found
    }
  }
  return search(root, kind === 'codex' ? 4 : 6)
}

type Reader = { kind: Provider; space?: string; path?: string; retry: number; tail: JsonlTail; parser: TranscriptParser }
export class Transcripts {
  private readers = new Map<string, Reader>()
  private bases: Record<Provider, string>
  constructor(private store: TraceStore, overrides: Partial<TranscriptRoots>) {
    const r = { ...roots(), ...overrides }
    this.bases = { agy: resolve(r.orca), cc: resolve(r.claude), codex: resolve(r.codex), pi: resolve(r.piSessions) }
  }
  reset() { this.readers.clear() }
  async poll(enabled: () => boolean, changed: () => void) {
    const sources = this.store.sources()
    const keys = new Set(sources.map(s => s.key))
    for (const key of this.readers.keys()) if (!keys.has(key)) this.readers.delete(key)
    for (const s of sources) {
      if (!enabled()) return
      const sid = s.sessionId, pane = s.paneKey ?? '', kind = provider(s.agent)
      if (!sid || !kind) continue
      const validSid = isPiPath(kind, sid)
        ? sid.length <= 4096 && !sid.includes('\0') && sid.endsWith('.jsonl')
        : /^[\w-][\w.-]{0,199}$/.test(sid)
      if (!validSid) continue
      const space = kind === 'agy' ? spaceHex(pane) : undefined
      const base = this.bases[kind], active = () => enabled() && this.store.local(s.key)
      const logId = parserId(kind, sid)
      const parser = () => new TranscriptParser(kind, logId, s.since)
      let reader = this.readers.get(s.key)
      if (!reader || reader.kind !== kind || reader.space !== space) {
        reader = { kind, space, tail: new JsonlTail(), parser: parser(), retry: 0 }
        this.readers.set(s.key, reader)
      }
      if (reader.retry > Date.now()) continue
      let dirty = false
      try {
        reader.path ??= await locate(kind, base, sid, space, active)
        if (!active()) continue
        if (reader.path && await reader.tail.read(base, reader.path, active, () => { reader.parser = parser() },
          (value, offset) => reader.parser.parse(value, offset, e => { if (this.store.transcript(s.key, e)) dirty = true }))) continue
      } catch { /* Missing, rotated or inaccessible logs must not disrupt hooks. */ }
      finally { if (dirty) changed() }
      reader.path = undefined
      reader.retry = Date.now() + (space ? 0 : 5000)
    }
  }
}
