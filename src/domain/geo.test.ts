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
