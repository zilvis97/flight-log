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
