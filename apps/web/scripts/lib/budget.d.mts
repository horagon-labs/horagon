// Types of scripts/lib/budget.mjs, so the tests typecheck under strict mode without allowJs.
// Keep it in step with the script.

export const GATES: { readonly home: number; readonly route: number; readonly site: number }
export const TRIPWIRE: { readonly route: string; readonly bytes: number }

export interface Marker {
  name: string
  strings: string[]
}
export const MARKERS: Marker[]
export const FORBIDDEN: Array<{ marker: string; routes: '*' | string[] }>
export const SERVER_ONLY: Marker[]
export const PENDING: Array<{ marker: string; route: string; slice: string }>
export const UNSERVED: Record<string, string>
export const EXPECTED_RED: Record<string, string>

export function gzipBytes(buf: Uint8Array): number
export function routeOf(manifestRel: string): string | null
export function pageManifests(nextDir: string): Array<{ route: string; file: string }>

export interface ClientManifest {
  clientModules?: Record<string, { id: string | number; chunks?: string[] }>
  entryJSFiles?: Record<string, string[]>
}
export function readClientManifest(file: string): ClientManifest
export function routeFiles(
  buildManifest: { rootMainFiles?: string[] },
  clientManifest: ClientManifest,
): Map<string, string[]>
export function markersIn(text: string, markers?: Marker[]): string[]
export function staticJsFiles(nextDir: string): string[]

export interface BuildFile {
  raw: number
  gzip: number
  text: string
}
export type Reader = (rel: string) => BuildFile
export function fileReader(nextDir: string): Reader

export interface SelfCheck {
  marker: string
  string: string
  where: string[]
  ok: boolean
}
export function markerSelfCheck(files: string[], read: Reader, markers?: Marker[]): SelfCheck[]

export interface ServerOnlyCheck {
  marker: string
  string: string
  /** Server files of the build that hold the string: at least one, or the check proves nothing. */
  server: string[]
  /** Client files that hold it: none. */
  client: string[]
  ok: boolean
}
export function serverJsFiles(nextDir: string): string[]
export function serverOnlyCheck(
  clientFiles: string[],
  serverFiles: string[],
  read: Reader,
  markers?: Marker[],
): ServerOnlyCheck[]

export interface RouteFile {
  file: string
  entries: string[]
  raw: number
  gzip: number
  markers: string[]
}
export interface RouteReport {
  route: string
  files: RouteFile[]
  /** Module scripts only (R6). */
  bytes: number
  /** With the noModule polyfill: the r7 count. */
  r7: number
  gate: number
  pass: boolean
  unserved: string | null
  markers: string[]
}
export interface Report {
  buildId: string
  polyfills: Array<{ file: string; gzip: number }>
  routes: RouteReport[]
  site: { bytes: number; files: number; gate: number; pass: boolean }
  tripwire: { bytes: number | null; limit: number; pass: boolean }
  selfCheck: SelfCheck[]
  forbidden: Array<{ route: string; marker: string }>
  serverOnly: ServerOnlyCheck[]
  pending: Array<{ marker: string; route: string; slice: string; present: boolean }>
  clientModules: Map<string, string>
  read: Reader
  pass: boolean
}
export function measure(nextDir: string): Report

export function chunkModules(text: string): Array<{ id: string | null; source: string }>
export function moduleName(id: string | null, clientModules: Map<string, string>): string
export function moduleHint(source: string): string | null
export function splitChunk(
  text: string,
  clientModules: Map<string, string>,
): Array<{
  id: string | null
  name: string
  raw: number
  gzip: number
  markers: string[]
  hint: string | null
}>
