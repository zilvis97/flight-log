import type { Airline, Airport, AirportAlias } from './types'

export interface AirportsJson { rows: (string | number | null)[][]; aliases: AirportAlias[] }
export interface AirlinesJson { rows: (string | number | null)[][] }

const norm = (s: string) => s.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]/g, '')
const inRange = (date: string, from?: string | null, to?: string | null) => (!from || date >= from) && (!to || date <= to)

export function airlineId(a: { icao: string | null; iata: string | null; name: string }): string {
  return a.icao ?? `${a.iata ?? ''}~${norm(a.name)}`
}

export interface AirlineHint { icao?: string | null; iata?: string | null; name?: string | null }
export interface AirlineResolution { airline: Airline | null; ambiguous: Airline[]; note?: string }

/** In-memory reference data with code/date-aware resolution. */
export class RefData {
  private airports = new Map<string, Airport>()
  private airportsByIata = new Map<string, Airport[]>()
  private aliases: AirportAlias[] = []
  private airlines = new Map<string, Airline>()
  private airlinesByIcao = new Map<string, Airline>()
  private airlinesByIata = new Map<string, Airline[]>()

  static fromJson(ap: AirportsJson, al: AirlinesJson): RefData {
    const r = new RefData()
    for (const [icao, iata, name, city, country, lat, lon, tz] of ap.rows) {
      r.addAirport({ icao: icao as string, iata: (iata as string) || null, name: name as string, city: city as string, country: country as string, lat: lat as number, lon: lon as number, tz: tz as string })
    }
    r.aliases = ap.aliases
    for (const [icao, iata, name, country, activeFrom, activeTo, verified] of al.rows) {
      const a = { icao: (icao as string) || null, iata: (iata as string) || null, name: name as string }
      r.addAirline({ ...a, id: airlineId(a), country: (country as string) ?? '', activeFrom: (activeFrom as string) || null, activeTo: (activeTo as string) || null, verified: verified === 1 })
    }
    return r
  }

  addAirport(a: Airport) {
    if (!a.tz) throw new Error(`Airport ${a.icao} has no timezone`)
    const prev = this.airports.get(a.icao)
    if (prev?.iata) this.airportsByIata.set(prev.iata, (this.airportsByIata.get(prev.iata) ?? []).filter((x) => x.icao !== a.icao))
    this.airports.set(a.icao, a)
    if (a.iata) this.airportsByIata.set(a.iata, [...(this.airportsByIata.get(a.iata) ?? []), a])
  }

  addAirline(a: Airline) {
    this.airlines.set(a.id, a)
    if (a.icao) this.airlinesByIcao.set(a.icao, a)
    if (a.iata) this.airlinesByIata.set(a.iata, [...(this.airlinesByIata.get(a.iata) ?? []).filter((x) => x.id !== a.id), a])
  }

  airport(id: string): Airport | undefined { return this.airports.get(id) }
  airline(id: string | null): Airline | undefined { return id ? this.airlines.get(id) : undefined }
  allAirports(): Iterable<Airport> { return this.airports.values() }

  /** Aliases (date-aware) → ICAO → IATA. */
  resolveAirport(codes: { iata?: string | null; icao?: string | null }, date: string): Airport | null {
    for (const [code, type] of [[codes.icao, 'icao'], [codes.iata, 'iata']] as const) {
      if (!code) continue
      const al = this.aliases.find((x) => x.code === code && x.codeType === type && inRange(date, x.validFrom, x.validTo))
      if (al) { const t = this.airports.get(al.targetIcao); if (t) return t }
    }
    if (codes.icao) { const a = this.airports.get(codes.icao); if (a) return a }
    if (codes.iata) { const list = this.airportsByIata.get(codes.iata) ?? []; if (list.length === 1) return list[0] }
    return null
  }

  /**
   * ICAO (if active on date) → IATA among airlines active on date (verified wins ties, then name) → exact name.
   * Never picks between multiple airlines sharing an IATA code without a tie-breaker.
   */
  resolveAirline(h: AirlineHint, date: string): AirlineResolution {
    let note: string | undefined
    if (h.icao) {
      const a = this.airlinesByIcao.get(h.icao)
      if (a && inRange(date, a.activeFrom, a.activeTo)) return { airline: a, ambiguous: [] }
      if (a) note = `${a.name} (${h.icao}) was not operating on ${date}`
    }
    if (h.iata) {
      let c = (this.airlinesByIata.get(h.iata) ?? []).filter((a) => inRange(date, a.activeFrom, a.activeTo))
      if (c.length > 1 && h.name) { const n = c.filter((a) => norm(a.name) === norm(h.name!)); if (n.length) c = n }
      if (c.length > 1) { const v = c.filter((a) => a.verified); if (v.length) c = v }
      if (c.length === 1) return { airline: c[0], ambiguous: [], note }
      if (c.length > 1) return { airline: null, ambiguous: c, note }
    }
    if (h.name) {
      const c = [...this.airlines.values()].filter((a) => norm(a.name) === norm(h.name!) && inRange(date, a.activeFrom, a.activeTo))
      if (c.length === 1) return { airline: c[0], ambiguous: [], note }
    }
    return { airline: null, ambiguous: [], note }
  }

  searchAirports(q: string, limit = 10): Airport[] {
    const s = q.trim().toUpperCase()
    if (!s) return []
    const n = norm(q)
    const scored: [number, Airport][] = []
    for (const a of this.airports.values()) {
      let score = 0
      if (a.iata === s) score = 100
      else if (a.icao === s) score = 90
      else if (norm(a.city) === n) score = 70
      else if (norm(a.city).startsWith(n)) score = 50
      else if (norm(a.name).includes(n)) score = 40
      if (score) scored.push([score + (a.iata ? 5 : 0), a])
    }
    return scored.sort((x, y) => y[0] - x[0]).slice(0, limit).map((x) => x[1])
  }
}
