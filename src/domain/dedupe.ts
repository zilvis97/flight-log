import type { RefData } from './refdata'
import type { Flight, FlightInput } from './types'
import { COMPARED_FIELDS, conflictReasons, flightToInput, isSameFlight, toFlight } from './importPlan'

export interface DedupePlan {
  /** Kept records, with gaps filled from their duplicates. */
  keep: Flight[]
  /** Ids of the duplicates folded into a kept record. */
  remove: string[]
}

const filled = (f: Flight) => COMPARED_FIELDS.filter((k) => f[k] != null).length

/**
 * Same flight imported separately in two places (e.g. one CSV per device before sync was connected).
 * Only flights from *different* import batches are folded together, and only without a conflict
 * (times > 3h apart, different registration), so a "Keep both" choice inside one import or a
 * manually added flight is never undone. The most complete record wins (newest on a tie);
 * fields it lacks are filled from the others.
 */
export function planDedupe(flights: Flight[], ref: RefData): DedupePlan {
  const groups: Flight[][] = []
  for (const f of [...flights].sort((a, b) => a.departureDateLocal.localeCompare(b.departureDateLocal) || a.id.localeCompare(b.id))) {
    if (!f.importBatchId) continue
    const g = groups.find((g) => g.every((x) => x.importBatchId !== f.importBatchId && isSameFlight(x, f) && !conflictReasons(x, f).length))
    if (g) g.push(f)
    else groups.push([f])
  }
  const keep: Flight[] = [], remove: string[] = []
  for (const g of groups.filter((g) => g.length > 1)) {
    const [best, ...rest] = [...g].sort((a, b) => filled(b) - filled(a) || b.createdAt.localeCompare(a.createdAt))
    const input = flightToInput(best) as unknown as Record<string, unknown>
    for (const o of rest) for (const k of COMPARED_FIELDS) if (input[k] == null && o[k] != null) input[k] = o[k]
    const merged = toFlight(input as unknown as FlightInput, ref, best.id, best.importBatchId).flight
    keep.push({ ...merged, createdAt: best.createdAt })
    remove.push(...rest.map((o) => o.id))
  }
  return { keep, remove }
}
