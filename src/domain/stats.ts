import type { RefData } from './refdata'
import type { CabinClass, Flight, FlightReason, SeatType } from './types'
import { effectiveStatus } from './flight'
import { distanceKm } from './geo'
import { CONTINENTS, continentOf } from './continents'

export interface Row { key: string; label: string; sub?: string; value: number }
export interface Stats {
  flights: number
  domestic: number
  international: number
  km: number
  minutes: number
  flightsWithoutDuration: number
  longest: { flight: Flight; km: number } | null
  shortest: { flight: Flight; km: number } | null
  cabin: Row[]
  seat: Row[]
  reason: Row[]
  continents: Row[]
  airports: Row[]
  airlines: Row[]
  aircraft: Row[]
  routes: Row[]
  countries: Row[]
}

export const MOON_KM = 384_400
export const KM_PER_MILE = 1.609344

const CABIN: [CabinClass, string][] = [['economy', 'Economy'], ['premium_economy', 'Premium economy'], ['business', 'Business'], ['first', 'First'], ['private', 'Private']]
const SEAT: [SeatType, string][] = [['window', 'Window'], ['middle', 'Middle'], ['aisle', 'Aisle']]
const REASON: [FlightReason, string][] = [['leisure', 'Leisure'], ['business', 'Business'], ['crew', 'Crew'], ['other', 'Other']]

function tally<T extends string>(flights: Flight[], get: (f: Flight) => T | null, labels: [T, string][]): Row[] {
  const rows: Row[] = labels.map(([key, label]) => ({ key, label, value: flights.filter((f) => get(f) === key).length }))
  rows.push({ key: 'unknown', label: 'Unknown', value: flights.filter((f) => get(f) == null).length })
  return rows
}

function top(m: Map<string, Row>): Row[] {
  return [...m.values()].sort((a, b) => b.value - a.value || a.label.localeCompare(b.label))
}
function bump(m: Map<string, Row>, key: string, label: string, sub?: string, by = 1) {
  const r = m.get(key) ?? { key, label, sub, value: 0 }
  r.value += by
  m.set(key, r)
}

/** Lifetime / per-year stats over flown flights (cancelled and upcoming excluded). */
export function computeStats(all: Flight[], ref: RefData, opts: { years?: string[]; now?: Date } = {}): Stats {
  const flights = all.filter((f) => effectiveStatus(f, opts.now) === 'flown' && (!opts.years?.length || opts.years.includes(f.departureDateLocal.slice(0, 4))))
  const airports = new Map<string, Row>(), airlines = new Map<string, Row>(), aircraft = new Map<string, Row>()
  const routes = new Map<string, Row>(), countries = new Map<string, Row>(), continents = new Map<string, Row>()
  let km = 0, minutes = 0, domestic = 0, noDur = 0
  let longest: Stats['longest'] = null, shortest: Stats['shortest'] = null
  const regionName = new Intl.DisplayNames(['en'], { type: 'region' })

  for (const f of flights) {
    const o = ref.airport(f.originId), d = ref.airport(f.destinationId)
    if (!o || !d) continue
    const dist = distanceKm(o, d)
    km += dist
    if (f.durationMinutes != null) minutes += f.durationMinutes
    else noDur++
    if (o.country && o.country === d.country) domestic++
    if (!longest || dist > longest.km) longest = { flight: f, km: dist }
    if (!shortest || dist < shortest.km) shortest = { flight: f, km: dist }
    for (const a of [o, d]) {
      bump(airports, a.icao, a.iata ?? a.icao, a.city)
      if (a.country) {
        let name = a.country
        try { name = regionName.of(a.country) ?? a.country } catch { /* keep code */ }
        bump(countries, a.country, name, a.country)
        const c = continentOf(a.country)
        if (c) bump(continents, c, c)
      }
    }
    const al = ref.airline(f.airlineId)
    if (al) bump(airlines, al.id, al.name, al.iata ?? al.icao ?? undefined)
    if (f.aircraftType) bump(aircraft, f.aircraftType, f.aircraftType, f.aircraftName ?? undefined)
    const [a, b] = [o, d].map((x) => x.iata ?? x.icao).sort()
    bump(routes, `${a}-${b}`, `${a} ⇄ ${b}`, [o.city, d.city].sort().join(' – '))
  }

  return {
    flights: flights.length,
    domestic,
    international: flights.length - domestic,
    km: Math.round(km),
    minutes,
    flightsWithoutDuration: noDur,
    longest,
    shortest,
    cabin: tally(flights, (f) => f.cabinClass, CABIN),
    seat: tally(flights, (f) => f.seatType, SEAT),
    reason: tally(flights, (f) => f.reason, REASON),
    continents: CONTINENTS.filter((c) => c !== 'Antarctica' || continents.has(c)).map((c) => ({ key: c, label: c, value: continents.get(c)?.value ?? 0 })).sort((x, y) => y.value - x.value),
    airports: top(airports),
    airlines: top(airlines),
    aircraft: top(aircraft),
    routes: top(routes),
    countries: top(countries),
  }
}

export const STAT_KINDS = ['flights', 'domestic', 'international', 'km', 'time', 'airports', 'countries', 'airlines'] as const
export type StatKind = (typeof STAT_KINDS)[number]
export const isStatKind = (s: string | null): s is StatKind => STAT_KINDS.includes(s as StatKind)

export interface Contribution {
  flight: Flight
  /** What this flight adds to the stat: 1 flight, km, minutes, or number of firsts. */
  value: number
  /** For airports/countries/airlines: what this flight reached for the first time. */
  firsts?: string[]
}

/**
 * The flights behind one headline stat (same filter as computeStats), each with its contribution,
 * in the stat's natural order ascending: date for counts and firsts, size for km and time.
 * Flights without a known duration have no time contribution and are left out of 'time'.
 */
export function statFlights(all: Flight[], ref: RefData, kind: StatKind, opts: { years?: string[]; now?: Date } = {}): Contribution[] {
  const flights = all
    .filter((f) => effectiveStatus(f, opts.now) === 'flown' && (!opts.years?.length || opts.years.includes(f.departureDateLocal.slice(0, 4))))
    .sort((a, b) => (a.departureUtc ?? a.departureDateLocal).localeCompare(b.departureUtc ?? b.departureDateLocal) || a.departureDateLocal.localeCompare(b.departureDateLocal))
  const out: Contribution[] = []
  const seen = new Set<string>()
  const regionName = new Intl.DisplayNames(['en'], { type: 'region' })
  for (const f of flights) {
    const o = ref.airport(f.originId), d = ref.airport(f.destinationId)
    if (!o || !d) continue
    const domestic = !!o.country && o.country === d.country
    switch (kind) {
      case 'flights': out.push({ flight: f, value: 1 }); break
      case 'domestic': if (domestic) out.push({ flight: f, value: 1 }); break
      case 'international': if (!domestic) out.push({ flight: f, value: 1 }); break
      case 'km': out.push({ flight: f, value: distanceKm(o, d) }); break
      case 'time': if (f.durationMinutes != null) out.push({ flight: f, value: f.durationMinutes }); break
      default: {
        const items: [string, string][] =
          kind === 'airports' ? [o, d].map((a) => [a.icao, a.iata ?? a.icao])
          : kind === 'countries' ? [o, d].filter((a) => a.country).map((a) => [a.country!, (() => { try { return regionName.of(a.country!) ?? a.country! } catch { return a.country! } })()])
          : (() => { const al = ref.airline(f.airlineId); return al ? [[al.id, al.name]] as [string, string][] : [] })()
        const firsts = items.filter(([k]) => !seen.has(k) && (seen.add(k), true)).map(([, label]) => label)
        if (firsts.length) out.push({ flight: f, value: firsts.length, firsts })
      }
    }
  }
  if (kind === 'km' || kind === 'time') out.sort((a, b) => a.value - b.value)
  return out
}
