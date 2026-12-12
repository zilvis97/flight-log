import type { Airline, Airport, Flight } from './types'

export interface ImportBatch {
  id: string
  createdAt: string
  filename: string
  added: number
  updated: number
  skipped: number
  /** Flights this batch overwrote, as they were before, so undo can put them back. */
  replaced?: { before: Flight; afterUpdatedAt: string }[]
}

/** Marks a deleted flight or import batch so the deletion propagates through sync. */
export interface Tombstone { id: string; deletedAt: string }

export interface Snapshot {
  flights: Flight[]
  batches: ImportBatch[]
  tombstones: Tombstone[]
  customAirlines: Airline[]
  customAirports: Airport[]
}

export const emptySnapshot = (): Snapshot => ({ flights: [], batches: [], tombstones: [], customAirlines: [], customAirports: [] })

const FORMAT = 'flightlog'
const VERSION = 1

/**
 * Merge two snapshots (commutative, idempotent).
 * Flights: newer updatedAt wins. Deletions: a tombstone removes a flight/batch unless the record was updated after it.
 */
export function mergeSnapshots(a: Snapshot, b: Snapshot): Snapshot {
  const tomb = new Map<string, Tombstone>()
  for (const t of [...a.tombstones, ...b.tombstones]) {
    const p = tomb.get(t.id)
    if (!p || t.deletedAt > p.deletedAt) tomb.set(t.id, t)
  }
  const flights = new Map<string, Flight>()
  for (const f of [...a.flights, ...b.flights]) {
    const p = flights.get(f.id)
    if (!p || f.updatedAt > p.updatedAt || (f.updatedAt === p.updatedAt && JSON.stringify(f) > JSON.stringify(p))) flights.set(f.id, f)
  }
  for (const [id, f] of flights) {
    const t = tomb.get(id)
    if (t && t.deletedAt >= f.updatedAt) flights.delete(id)
  }
  const union = <T,>(xs: T[], key: (x: T) => string) => [...new Map(xs.map((x) => [key(x), x])).values()]
  return sortSnapshot({
    flights: [...flights.values()],
    batches: union([...a.batches, ...b.batches], (x) => x.id).filter((x) => !tomb.has(x.id)),
    tombstones: [...tomb.values()],
    customAirlines: union([...a.customAirlines, ...b.customAirlines], (x) => x.id),
    customAirports: union([...a.customAirports, ...b.customAirports], (x) => x.icao),
  })
}

function sortSnapshot(s: Snapshot): Snapshot {
  const by = <T,>(k: (x: T) => string) => (x: T, y: T) => k(x).localeCompare(k(y))
  return {
    flights: [...s.flights].sort(by((f) => `${f.departureDateLocal} ${f.departureTimeLocal ?? ''} ${f.id}`)),
    batches: [...s.batches].sort(by((b) => b.createdAt + b.id)),
    tombstones: [...s.tombstones].sort(by((t) => t.id)),
    customAirlines: [...s.customAirlines].sort(by((a) => a.id)),
    customAirports: [...s.customAirports].sort(by((a) => a.icao)),
  }
}

/** One record per line, so the data repo's git history shows readable per-flight diffs. */
export function serializeSnapshot(s: Snapshot): string {
  const sorted = sortSnapshot(s)
  const arr = (xs: unknown[]) => (xs.length ? `[\n${xs.map((x) => `    ${JSON.stringify(x)}`).join(',\n')}\n  ]` : '[]')
  return `{\n  "format": "${FORMAT}",\n  "version": ${VERSION},\n${(Object.keys(sorted) as (keyof Snapshot)[]).map((k) => `  "${k}": ${arr(sorted[k])}`).join(',\n')}\n}\n`
}

export function parseSnapshot(text: string): Snapshot {
  const j = JSON.parse(text)
  if (j.format !== FORMAT) throw new Error('Not a flightlog data file')
  if (j.version > VERSION) throw new Error(`Data file version ${j.version} is newer than this app supports (${VERSION}); reload the app`)
  return { ...emptySnapshot(), ...Object.fromEntries(Object.keys(emptySnapshot()).map((k) => [k, j[k] ?? []])) } as Snapshot
}
