import type { RefData } from './refdata'
import type { Flight } from './types'
import { effectiveStatus } from './flight'

const R_KM = 6371.0088
const rad = (d: number) => (d * Math.PI) / 180
const deg = (r: number) => (r * 180) / Math.PI

export interface LatLon { lat: number; lon: number }

export function distanceKm(a: LatLon, b: LatLon): number {
  const dLat = rad(b.lat - a.lat), dLon = rad(b.lon - a.lon)
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLon / 2) ** 2
  return 2 * R_KM * Math.asin(Math.min(1, Math.sqrt(h)))
}

/**
 * Great-circle path as [lon, lat] points. Longitudes are unwrapped (may exceed ±180)
 * so routes crossing the antimeridian draw as one continuous line.
 */
export function greatCircle(a: LatLon, b: LatLon, segments = 64): [number, number][] {
  const toV = (p: LatLon) => [Math.cos(rad(p.lat)) * Math.cos(rad(p.lon)), Math.cos(rad(p.lat)) * Math.sin(rad(p.lon)), Math.sin(rad(p.lat))]
  const va = toV(a), vb = toV(b)
  const omega = Math.acos(Math.max(-1, Math.min(1, va[0] * vb[0] + va[1] * vb[1] + va[2] * vb[2])))
  if (omega < 1e-9) return [[a.lon, a.lat], [b.lon, b.lat]]
  const pts: [number, number][] = []
  for (let i = 0; i <= segments; i++) {
    const t = i / segments
    const s1 = Math.sin((1 - t) * omega) / Math.sin(omega), s2 = Math.sin(t * omega) / Math.sin(omega)
    const v = [s1 * va[0] + s2 * vb[0], s1 * va[1] + s2 * vb[1], s1 * va[2] + s2 * vb[2]]
    let lon = deg(Math.atan2(v[1], v[0]))
    const lat = deg(Math.atan2(v[2], Math.hypot(v[0], v[1])))
    if (pts.length) { const prev = pts[pts.length - 1][0]; while (lon - prev > 180) lon -= 360; while (lon - prev < -180) lon += 360 }
    pts.push([lon, lat])
  }
  return pts
}

export interface Route { key: string; a: string; b: string; flights: number; upcoming: number; km: number; years: string[] }
export interface AirportVisit { icao: string; visits: number }
export interface RouteSummary {
  routes: Route[]
  airports: AirportVisit[]
  totals: { flights: number; km: number; minutes: number; airports: number; countries: number; routes: number }
}

/** years: empty/undefined = all years. */
export interface RouteFilter { years?: string[]; includeUpcoming?: boolean; now?: Date }

/** Aggregate flights into undirected routes + airport visit counts. Cancelled flights are always excluded. */
export function summarizeRoutes(flights: Flight[], ref: RefData, f: RouteFilter = {}): RouteSummary {
  const routes = new Map<string, Route>()
  const visits = new Map<string, number>()
  const countries = new Set<string>()
  let km = 0, minutes = 0, count = 0
  for (const fl of flights) {
    const st = effectiveStatus(fl, f.now)
    if (st === 'cancelled' || (st === 'upcoming' && !f.includeUpcoming)) continue
    if (f.years?.length && !f.years.includes(fl.departureDateLocal.slice(0, 4))) continue
    const o = ref.airport(fl.originId), d = ref.airport(fl.destinationId)
    if (!o || !d) continue
    const [a, b] = [o.icao, d.icao].sort()
    const key = `${a}-${b}`
    const dist = distanceKm(o, d)
    const r = routes.get(key) ?? { key, a, b, flights: 0, upcoming: 0, km: Math.round(dist), years: [] }
    if (st === 'upcoming') r.upcoming++
    else r.flights++
    const y = fl.departureDateLocal.slice(0, 4)
    if (!r.years.includes(y)) r.years.push(y)
    routes.set(key, r)
    if (st === 'upcoming') continue // totals and visits count flown flights only
    count++; km += dist; minutes += fl.durationMinutes ?? 0
    for (const ap of [o, d]) { visits.set(ap.icao, (visits.get(ap.icao) ?? 0) + 1); if (ap.country) countries.add(ap.country) }
  }
  for (const r of routes.values()) {
    r.years.sort()
    for (const id of [r.a, r.b]) if (!visits.has(id)) visits.set(id, 0) // upcoming-only airports still get a dot
  }
  return {
    routes: [...routes.values()].sort((x, y) => y.flights - x.flights || y.upcoming - x.upcoming),
    airports: [...visits].map(([icao, v]) => ({ icao, visits: v })).sort((x, y) => y.visits - x.visits),
    totals: { flights: count, km: Math.round(km), minutes, airports: [...visits.values()].filter((v) => v > 0).length, countries: countries.size, routes: [...routes.values()].filter((r) => r.flights > 0).length },
  }
}
