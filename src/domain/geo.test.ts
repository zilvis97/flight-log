import { describe, expect, it } from 'vitest'
import { distanceKm, greatCircle } from './geo'

describe('geo', () => {
  it('computes distances and continuous great-circle arcs', () => {
    const sin = { lat: 1.35, lon: 103.99 }, lhr = { lat: 51.47, lon: -0.454 }
    expect(distanceKm(sin, lhr)).toBeGreaterThan(10_850)
    expect(distanceKm(sin, lhr)).toBeLessThan(10_900)
    const arc = greatCircle(sin, lhr, 32)
    expect(arc[0]).toEqual([expect.closeTo(103.99, 6), expect.closeTo(1.35, 6)])
    expect(Math.max(...arc.map((p) => p[1]))).toBeGreaterThan(51.47) // bows north, not a straight line
    // SYD → LAX crosses the antimeridian: no ±360 jumps between points
    const pac = greatCircle({ lat: -33.95, lon: 151.18 }, { lat: 33.94, lon: -118.41 })
    for (let i = 1; i < pac.length; i++) expect(Math.abs(pac[i][0] - pac[i - 1][0])).toBeLessThan(10)
    expect(pac.at(-1)![0]).toBeCloseTo(-118.41 + 360, 4)
  })
})

describe('statFlights', () => {
  it('lists the flights behind each headline stat, consistent with computeStats', async () => {
    const { computeStats, statFlights } = await import('./stats')
    const { csv, importInto, loadRef } = await import('../test/fixtures')
    const ref = loadRef()
    const row = (Date: string, From: string, To: string, Duration: string, Airline = '') => ({ Date, From, To, Duration, Airline, 'Dep time': '10:00:00' })
    const { db } = importInto([], csv([
      row('2024-05-03', 'Paris (CDG/LFPG)', 'Nice (NCE/LFMN)', '01:30:00', 'Air France (AF/AFR)'),
      row('2024-05-01', 'London (LHR/EGLL)', 'Paris (CDG/LFPG)', '01:15:00', 'British Airways (BA/BAW)'),
      row('2024-05-05', 'Nice (NCE/LFMN)', 'London (LHR/EGLL)', '', 'British Airways (BA/BAW)'),
      row('2023-01-01', 'London (LHR/EGLL)', 'New York (JFK/KJFK)', '08:00:00'),
    ]), ref)
    const now = new Date('2026-01-01')
    const opts = { years: ['2024'], now }
    const s = computeStats(db, ref, opts)
    const sum = (k: Parameters<typeof statFlights>[2]) => statFlights(db, ref, k, opts).reduce((n, c) => n + c.value, 0)

    expect(statFlights(db, ref, 'flights', opts).map((c) => c.flight.departureDateLocal)).toEqual(['2024-05-01', '2024-05-03', '2024-05-05'])
    expect(statFlights(db, ref, 'domestic', opts).map((c) => c.flight.originId)).toEqual(['LFPG'])
    expect(sum('international')).toBe(s.international)
    const km = statFlights(db, ref, 'km', opts)
    expect(km.map((c) => c.value)).toEqual([...km.map((c) => c.value)].sort((a, b) => a - b)) // ascending
    expect(Math.round(sum('km'))).toBe(s.km)
    expect(statFlights(db, ref, 'time', opts).map((c) => c.value)).toEqual([75, 90]) // unknown duration left out
    const ap = statFlights(db, ref, 'airports', opts)
    expect(ap.map((c) => c.firsts)).toEqual([['LHR', 'CDG'], ['NCE']]) // order first reached
    expect(sum('airports')).toBe(s.airports.length)
    expect(statFlights(db, ref, 'countries', opts).map((c) => c.firsts)).toEqual([['United Kingdom', 'France']])
    expect(statFlights(db, ref, 'airlines', opts).map((c) => c.firsts)).toEqual([['British Airways'], ['Air France']])
    expect(sum('airlines')).toBe(s.airlines.length)
  })
})
