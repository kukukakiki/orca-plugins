// The generated Orca tsconfig includes DOM + Orca types, not @types/node.
// Only the trusted Worker and its filesystem fixtures use these Node builtins.
declare module 'node:process' {
  export const platform: string, env: Record<string, string | undefined>
}
declare module 'node:os' {
  export function homedir(): string
  export function tmpdir(): string
}
declare module 'node:path' {
  export function resolve(...parts: string[]): string
  export function join(...parts: string[]): string
  export function dirname(path: string): string
}
declare module 'node:crypto' {
  export function createHash(name: 'sha256'): { update(value: string): { digest(encoding: 'hex'): string } }
}
declare module 'node:buffer' {
  export interface Buffer extends Uint8Array {
    subarray(start?: number, end?: number): Buffer
    equals(bytes: Uint8Array): boolean
    toString(encoding?: 'utf8'): string
  }
  export const Buffer: {
    from(value: string | Uint8Array): Buffer
    alloc(length: number): Buffer
    concat(parts: Uint8Array[]): Buffer
  }
}
declare module 'node:fs' {
  type Entry = { isDirectory(): boolean; isFile(): boolean; isSymbolicLink(): boolean }
  type Stat = Entry & { dev: number; ino: number; size: number; mtimeMs: number }
  export const constants: { O_RDONLY: number; O_NOFOLLOW?: number; O_NONBLOCK?: number }
  export function lstatSync(path: string): Stat
  export const promises: {
    lstat(path: string): Promise<Stat>
    opendir(path: string): Promise<AsyncIterable<Entry & { name: string }>>
    open(path: string, flags: number): Promise<{
      stat(): Promise<Stat>
      read(buffer: Uint8Array, offset: number, length: number, position: number): Promise<{ bytesRead: number }>
      close(): Promise<void>
    }>
  }
  export function mkdtempSync(prefix: string): string
  export function mkdirSync(path: string, options: { recursive: true }): string | undefined
  export function writeFileSync(path: string, data: string | Uint8Array): void
  export function appendFileSync(path: string, data: string | Uint8Array): void
  export function renameSync(from: string, to: string): void
  export function symlinkSync(target: string, path: string, type?: 'dir' | 'file' | 'junction'): void
  export function rmSync(path: string, options: { recursive: true; force: true }): void
}
