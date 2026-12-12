import 'fake-indexeddb/auto'
import { describe, expect, it } from 'vitest'
import { FlightDb, applyDedupe, undoImport } from './db'
import { planDedupe } from '../domain/dedupe'
import { ConflictError, syncOnce, type Remote } from './sync'
import { mergeSnapshots, parseSnapshot, serializeSnapshot, emptySnapshot } from '../domain/snapshot'
import { csv, importInto, loadRef } from '../test/fixtures'
import type { Flight } from '../domain/types'

/** In-memory stand-in for the GitHub contents API (sha = version counter). */
function fakeRemote() {
  const state = { text: null as string | null, v: 0, puts: 0, failNext: false }
  const remote: Remote = {
    async get() { return { text: state.text, sha: state.text == null ? null : String(state.v) } },
    async put(text, sha) {
      if (state.failNext) { state.failNext = false; state.v++; throw new ConflictError('race') }
      if (sha !== (state.text == null ? null : String(state.v))) throw new ConflictError('stale sha')
      state.text = text; state.v++; state.puts++
    },
  }
  return { state, remote }
}

const flight = (id: string, updatedAt: string, extra: Partial<Flight> = {}) => ({ id, updatedAt, departureDateLocal: '2025-01-01', departureTimeLocal: null, note: null, ...extra }) as Flight
let n = 0
const device = () => new FlightDb(`dev-${++n}`)

describe('snapshot merge', () => {
  it('is last-writer-wins per flight, honours deletions, and round-trips through the file format', () => {
    const a = { ...emptySnapshot(), flights: [flight('1', '2025-01-01T00:00:00Z', { note: 'old' }), flight('2', '2025-01-01T00:00:00Z')] }
    const b = { ...emptySnapshot(), flights: [flight('1', '2025-02-01T00:00:00Z', { note: 'new' }), flight('3', '2025-01-01T00:00:00Z')], tombstones: [{ id: '2', deletedAt: '2025-01-02T00:00:00Z' }] }
    const m = mergeSnapshots(a, b)
    expect(m.flights.map((f) => [f.id, f.note])).toEqual([['1', 'new'], ['3', null]])
    expect(mergeSnapshots(b, a)).toEqual(m) // commutative
    expect(mergeSnapshots(m, a)).toEqual(m) // idempotent
    // A flight edited after its deletion survives
    expect(mergeSnapshots(m, { ...emptySnapshot(), flights: [flight('2', '2025-03-01T00:00:00Z')] }).flights.map((f) => f.id)).toContain('2')
    expect(parseSnapshot(serializeSnapshot(m))).toEqual(m)
    expect(serializeSnapshot(m).split('\n').filter((l) => l.includes('"id":"')).length).toBe(3) // one record per line
    expect(() => parseSnapshot('{"format":"flightlog","version":99}')).toThrow(/newer/)
  })
})

/** n made-up flights on distinct days (two disjoint "files" never dedupe against each other). */
const fakeLog = (n: number, startDay: number) =>
  csv(Array.from({ length: n }, (_, i) => ({ Date: `2024-03-${String(startDay + i).padStart(2, '0')}`, 'Flight number': `XY${100 + startDay + i}`, From: 'Frankfurt (FRA/EDDF)', To: 'Riga (RIX/EVRA)', 'Dep time': '10:00:00', 'Arr time': '13:30:00' })))

describe('syncOnce across two devices', () => {
  it('propagates imports, deletions and edits, retries on races, and is a no-op when in sync', async () => {
    const ref = loadRef()
    const { state, remote } = fakeRemote()
    const A = device(), B = device()

    // Device A imports a file and syncs to an empty remote
    const exp = importInto([], fakeLog(5, 1), ref, 'batchA')
    await A.flights.bulkPut(exp.db)
    await A.batches.put({ id: 'batchA', createdAt: '2024-04-01T00:00:00Z', filename: 'a.csv', added: 5, updated: 0, skipped: 0 })
    expect(await syncOnce(A, remote)).toEqual({ pushed: true, flights: 5 })

    // Device B imports another file offline, then syncs: gets A's flights, pushes the union
    const ded = importInto([], fakeLog(7, 10), ref, 'batchB')
    await B.flights.bulkPut(ded.db)
    expect(await syncOnce(B, remote)).toEqual({ pushed: true, flights: 12 })
    expect(await syncOnce(A, remote)).toEqual({ pushed: false, flights: 12 })
    expect(await A.flights.count()).toBe(12)

    // A undoes its batch (tombstones), B edits a flight; a concurrent write forces one retry
    await undoImport('batchA', A, '2027-01-01T00:00:00Z')
    state.failNext = true
    expect(await syncOnce(A, remote)).toEqual({ pushed: true, flights: 7 })

    const edited = (await B.flights.toArray()).find((f) => f.importBatchId === 'batchB')!
    await B.flights.put({ ...edited, note: 'edited on B', updatedAt: '2027-02-01T00:00:00Z' })
    expect(await syncOnce(B, remote)).toEqual({ pushed: true, flights: 7 })
    expect(await syncOnce(A, remote)).toEqual({ pushed: false, flights: 7 })
    expect((await A.flights.get(edited.id))!.note).toBe('edited on B')
    expect(await B.batches.get('batchA')).toBeUndefined()
    const putsBefore = state.puts
    await syncOnce(A, remote); await syncOnce(B, remote)
    expect(state.puts).toBe(putsBefore)
  })
})

describe('first sync with the same flights imported on two devices', () => {
  it('merges the duplicates and removes them everywhere', async () => {
    const ref = loadRef()
    const { remote } = fakeRemote()
    const A = device(), B = device()
    const file = fakeLog(4, 1)
    await A.flights.bulkPut(importInto([], file, ref, 'a1').db)
    const onB = importInto([], file, ref, 'b1').db
    onB[0] = { ...onB[0], registration: 'YL-ABC' } // B knows one extra detail
    await B.flights.bulkPut(onB)
    // A keeps both of a pair it chose to keep inside one import: never folded
    const keepBoth = importInto([], fakeLog(1, 20), ref, 'a2').db[0]
    await A.flights.bulkPut([keepBoth, { ...keepBoth, id: 'kept-both-copy' }])

    await syncOnce(A, remote); await syncOnce(B, remote)
    expect(await B.flights.count()).toBe(10) // 4 + 4 + 2: the bug

    const plan = planDedupe(await B.flights.toArray(), ref)
    expect(plan.remove).toHaveLength(4)
    await applyDedupe(plan, B)
    await syncOnce(B, remote); await syncOnce(A, remote)
    for (const d of [A, B]) {
      const fl = await d.flights.toArray()
      expect(fl).toHaveLength(6)
      expect(fl.filter((f) => f.registration === 'YL-ABC')).toHaveLength(1) // detail kept from the dropped copy
    }
    expect(planDedupe(await A.flights.toArray(), ref).remove).toEqual([])
  })
})
