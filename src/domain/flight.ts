import type { Flight, FlightInput } from './types'
import { USER_ID } from './types'
import type { RefData } from './refdata'
import { deriveTimes } from './time'

export function normalizeFlightNumber(s: string | null | undefined): string | null {
  const v = (s ?? '').toUpperCase().replace(/\s+/g, '')
  return v || null
}

/** Split a flight number into its carrier designator (IATA 2-char or ICAO 3-letter) and number. */
export function splitFlightNumber(fn: string | null): { iata?: string; icao?: string; number: string } | null {
  if (!fn) return null
  let m = /^([A-Z]{3})(\d{1,4}[A-Z]?)$/.exec(fn)
  if (m) return { icao: m[1], number: m[2] }
  m = /^([A-Z0-9]{2})(\d{1,4}[A-Z]?)$/.exec(fn)
  if (m && /[A-Z]/.test(m[1])) return { iata: m[1], number: m[2] }
  return null
}

export interface DerivedFlight { flight: Omit<Flight, 'id' | 'createdAt' | 'updatedAt' | 'importBatchId'>; warnings: string[] }

export function deriveFlight(input: FlightInput, ref: RefData): DerivedFlight {
  const o = ref.airport(input.originId)
  const d = ref.airport(input.destinationId)
  if (!o || !d) throw new Error(`unknown airport ${!o ? input.originId : input.destinationId}`)
  const t = deriveTimes({
    depDate: input.departureDateLocal,
    depTime: input.departureTimeLocal,
    arrTime: input.arrivalTimeLocal,
    arrDate: input.arrivalDateLocal,
    durationMinutes: input.durationMinutes,
    depTz: o.tz,
    arrTz: d.tz,
  })
  const { arrivalDateLocal: _ignored, ...rest } = input
  return {
    flight: {
      ...rest,
      userId: USER_ID,
      flightNumber: normalizeFlightNumber(input.flightNumber),
      arrivalDateLocal: t.arrDate,
      departureUtc: t.depUtc,
      arrivalUtc: t.arrUtc,
      durationMinutes: t.durationMinutes,
    },
    warnings: t.warnings,
  }
}

/** Effective status: stored cancelled wins; otherwise flown/upcoming is decided by date. */
export function effectiveStatus(f: Pick<Flight, 'status' | 'departureDateLocal' | 'departureUtc'>, now = new Date()): Flight['status'] {
  if (f.status === 'cancelled') return 'cancelled'
  if (f.departureUtc) return new Date(f.departureUtc) > now ? 'upcoming' : 'flown'
  return f.departureDateLocal > now.toISOString().slice(0, 10) ? 'upcoming' : 'flown'
}
