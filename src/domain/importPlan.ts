import type { Airline, Flight, FlightInput } from './types'
import type { RefData } from './refdata'
import { airlineId } from './refdata'
import type { ParsedRow } from './fr24'
import { deriveFlight } from './flight'
import { dayDiff } from './time'
import { findSequenceIssues } from './sequence'

export type RowStatus = 'new' | 'duplicate' | 'conflict' | 'error'
export type RowAction = 'add' | 'skip' | 'merge' | 'replace'

export interface FieldDiff { field: keyof Flight; existing: unknown; incoming: unknown; kind: 'adds' | 'differs' }

export interface ImportRow {
  line: number
  status: RowStatus
  action: RowAction
  flight: Flight | null // candidate record (temp id) built from the row
  input: FlightInput | null
  match: Flight | null
  diffs: FieldDiff[]
  errors: string[]
  warnings: string[]
  suggestedDate: string | null
  useSuggestedDate: boolean
  newAirline?: ParsedRow['newAirline']
}

export const COMPARED_FIELDS: (keyof Flight)[] = [
  'departureDateLocal', 'departureTimeLocal', 'arrivalTimeLocal', 'flightNumber', 'airlineId', 'durationMinutes',
  'aircraftType', 'aircraftName', 'registration', 'seatNumber', 'seatType', 'cabinClass', 'reason', 'bookingReference', 'note',
]
const CONFLICT_TIME_MIN = 180

const normReg = (r: string | null) => (r ? r.toUpperCase().replace(/[^A-Z0-9]/g, '') : null)

/** Spec §6: same route, dates ±1 day, flight numbers equal or either missing. Cancelled never matches non-cancelled. */
export function isSameFlight(a: Flight, b: Flight): boolean {
  if ((a.status === 'cancelled') !== (b.status === 'cancelled')) return false
  if (a.originId !== b.originId || a.destinationId !== b.destinationId) return false
  if (Math.abs(dayDiff(a.departureDateLocal, b.departureDateLocal)) > 1) return false
  return !a.flightNumber || !b.flightNumber || a.flightNumber === b.flightNumber
}

/** Material differences that make a match a conflict rather than a duplicate. */
export function conflictReasons(existing: Flight, incoming: Flight): string[] {
  const r: string[] = []
  // Compare time of day (dates may legitimately differ by a day between sources).
  const tod = (t: string | null) => (t ? Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5)) : null)
  const ta = tod(existing.departureTimeLocal), tb = tod(incoming.departureTimeLocal)
  if (ta != null && tb != null) {
    const d = Math.abs(ta - tb)
    const diff = Math.min(d, 1440 - d)
    if (diff > CONFLICT_TIME_MIN) r.push(`departure times differ by ${Math.round(diff / 60)}h (${existing.departureTimeLocal} vs ${incoming.departureTimeLocal})`)
  }
  const ra = normReg(existing.registration), rb = normReg(incoming.registration)
  if (ra && rb && ra !== rb) r.push(`registration ${existing.registration} vs ${incoming.registration}`)
  return r
}

export function diffFlights(existing: Flight, incoming: Flight): FieldDiff[] {
  const out: FieldDiff[] = []
  for (const field of COMPARED_FIELDS) {
    const a = existing[field] ?? null, b = incoming[field] ?? null
    if (a === b || b === null) continue
    out.push({ field, existing: a, incoming: b, kind: a === null ? 'adds' : 'differs' })
  }
  return out
}

function matchScore(a: Flight, b: Flight) {
  return (a.departureDateLocal === b.departureDateLocal ? 2 : 0) + (a.flightNumber && a.flightNumber === b.flightNumber ? 1 : 0)
}

const now = () => new Date().toISOString()

export function flightToInput(f: Flight): FlightInput {
  const { id: _i, userId: _u, arrivalDateLocal: _a, departureUtc: _d, arrivalUtc: _r, importBatchId: _b, createdAt: _c, updatedAt: _t, ...input } = f
  return input
}

export function toFlight(input: FlightInput, ref: RefData, id: string, batchId: string | null): { flight: Flight; warnings: string[] } {
  const d = deriveFlight(input, ref)
  const ts = now()
  return { flight: { ...d.flight, id, importBatchId: batchId, createdAt: ts, updatedAt: ts }, warnings: d.warnings }
}

/** Classify every parsed row against existing flights (and earlier rows of the same file). Pure; writes nothing. */
export function planImport(parsed: ParsedRow[], existing: Flight[], ref: RefData): ImportRow[] {
  const pool: Flight[] = [...existing]
  const rows: ImportRow[] = []
  for (const p of parsed) {
    const base = { line: p.line, input: p.input, errors: [...p.errors], warnings: [...p.warnings], suggestedDate: null, useSuggestedDate: false, newAirline: p.newAirline }
    if (!p.input) { rows.push({ ...base, status: 'error', action: 'skip', flight: null, match: null, diffs: [] }); continue }
    if (p.newAirline && !ref.airline(airlineId(p.newAirline))) {
      ref.addAirline({ ...p.newAirline, id: airlineId(p.newAirline), country: '', activeFrom: null, activeTo: null, verified: false, custom: true })
    }
    const { flight, warnings } = toFlight(p.input, ref, `tmp-${p.line}`, null)
    base.warnings.push(...warnings)
    // A cancellation for a booking already logged (same flight number/route/±1 day) updates it instead of adding a second record.
    const cancels = flight.status === 'cancelled' && flight.flightNumber
      ? pool.find((f) => f.status !== 'cancelled' && isSameFlight(f, { ...flight, status: f.status }) && f.flightNumber === flight.flightNumber)
      : undefined
    if (cancels) {
      rows.push({ ...base, warnings: [...base.warnings, `cancels your logged ${cancels.flightNumber} on ${cancels.departureDateLocal}`], status: 'conflict', action: 'replace', flight, match: cancels, diffs: [{ field: 'status', existing: cancels.status, incoming: 'cancelled', kind: 'differs' }, ...diffFlights(cancels, flight)] })
      continue
    }
    const matches = pool.filter((f) => isSameFlight(f, flight)).sort((a, b) => matchScore(b, flight) - matchScore(a, flight))
    const match = matches[0] ?? null
    if (!match) {
      rows.push({ ...base, status: 'new', action: 'add', flight, match: null, diffs: [] })
      pool.push(flight)
      continue
    }
    const reasons = conflictReasons(match, flight)
    const diffs = diffFlights(match, flight)
    if (reasons.length) rows.push({ ...base, warnings: [...base.warnings, ...reasons], status: 'conflict', action: 'skip', flight, match, diffs })
    else rows.push({ ...base, status: 'duplicate', action: 'skip', flight, match, diffs })
  }

  // Impossible sequences across existing + to-be-added flights.
  const adding = rows.filter((r) => r.status === 'new').map((r) => r.flight!)
  const byId = new Map([...existing, ...adding].map((f) => [f.id, f]))
  for (const issue of findSequenceIssues([...existing, ...adding])) {
    const row = rows.find((r) => r.flight?.id === issue.flightId)
    if (!row) continue
    const other = byId.get(issue.otherId)!
    row.warnings.push(`impossible sequence: ${issue.message} (${other.flightNumber ?? 'no number'} ${other.originId}→${other.destinationId})`)
    row.suggestedDate = issue.suggestedDate
  }
  return rows
}

export interface ImportCommit { add: Flight[]; update: Flight[]; newAirlines: Airline[] }

/** Turn a reviewed plan into concrete writes. */
export function commitPlan(rows: ImportRow[], ref: RefData, batchId: string, makeId: () => string = () => crypto.randomUUID()): ImportCommit {
  const add: Flight[] = []
  const update: Flight[] = []
  const newAirlines = new Map<string, Airline>()
  for (const r of rows) {
    if (!r.input || r.action === 'skip') continue
    const input = r.useSuggestedDate && r.suggestedDate ? { ...r.input, departureDateLocal: r.suggestedDate } : r.input
    if (r.newAirline) { const a = ref.airline(airlineId(r.newAirline)); if (a?.custom) newAirlines.set(a.id, a) }
    if (r.action === 'add') { add.push(toFlight(input, ref, makeId(), batchId).flight); continue }
    if (!r.match) continue
    const incoming = toFlight(input, ref, r.match.id, r.match.importBatchId).flight
    if (r.action === 'replace') update.push({ ...incoming, createdAt: r.match.createdAt })
    else if (r.action === 'merge') {
      // Fill only fields the existing record lacks, then re-derive UTC/arrival date.
      const merged = flightToInput(r.match) as unknown as Record<string, unknown>
      for (const d of diffFlights(r.match, incoming)) if (d.kind === 'adds') merged[d.field] = d.incoming
      const f = toFlight(merged as unknown as FlightInput, ref, r.match.id, r.match.importBatchId).flight
      update.push({ ...f, createdAt: r.match.createdAt })
    }
  }
  return { add, update, newAirlines: [...newAirlines.values()] }
}

export function summarize(rows: ImportRow[]) {
  const c = { new: 0, duplicate: 0, conflict: 0, error: 0, warnings: 0 }
  for (const r of rows) { c[r.status]++; if (r.warnings.length) c.warnings++ }
  return c
}
