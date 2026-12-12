import 'fake-indexeddb/auto'
import { FlightDb, applyImport, undoImport } from '../data/db'
import { describe, expect, it } from 'vitest'
import { csv, importInto, loadRef } from '../test/fixtures'
import { parseFr24Csv } from './fr24'
import { commitPlan, planImport } from './importPlan'
describe('dedupe rules (§6, §11)', () => {
  const base = { Date: '2025-06-10', 'Flight number': 'XY123', From: 'Frankfurt (FRA/EDDF)', To: 'Riga (RIX/EVRA)', 'Dep time': '22:55:00', 'Arr time': '01:10:00', Duration: '01:15:00' }

  it('classifies duplicates, conflicts and distinct flights', () => {
    const ref = loadRef()
    const { db } = importInto([], csv([base]), ref)
    const plan = (rows: Record<string, string>[]) => planImport(parseFr24Csv(csv(rows.map((r) => ({ ...base, ...r }))), ref), db, ref)

    // §11.2 same flight dated a day later in another source → duplicate, reports the date diff
    const [shifted] = plan([{ Date: '2025-06-11' }])
    expect(shifted.status).toBe('duplicate')
    expect(shifted.diffs.map((d) => d.field)).toContain('departureDateLocal')
    // §11.6 missing flight number still dedupes
    expect(plan([{ 'Flight number': '' }])[0].status).toBe('duplicate')
    // Different flight number on same route/day → distinct flight
    expect(plan([{ 'Flight number': 'XY125' }])[0].status).toBe('new')
    // §11.11 same number, same route, different year → distinct
    expect(plan([{ Date: '2026-07-06' }])[0].status).toBe('new')
    // Times differ by > 3h → conflict; extra registration on a duplicate is offered as an enrichment
    expect(plan([{ 'Dep time': '06:00:00', 'Arr time': '08:15:00' }])[0].status).toBe('conflict')
    const enrich = plan([{ Registration: 'YL-ABC' }])[0]
    expect(enrich.status).toBe('duplicate')
    expect(enrich.diffs).toEqual([{ field: 'registration', existing: null, incoming: 'YL-ABC', kind: 'adds' }])
    // Duplicates inside one file are caught too
    expect(plan([{ Date: '2025-08-01' }, { Date: '2025-08-01' }]).map((r) => r.status)).toEqual(['new', 'duplicate'])
  })

  it('merge fills gaps and re-derives; conflicts can be replaced', () => {
    const ref = loadRef()
    const first = importInto([], csv([{ ...base, 'Dep time': '00:00:00', 'Arr time': '00:00:00' }]), ref, 'a')
    expect(first.db[0].departureUtc).toBeNull()
    const rows = planImport(parseFr24Csv(csv([{ ...base, Registration: 'yl-abc' }]), ref), first.db, ref)
    rows[0].action = 'merge'
    const c = commitPlan(rows, ref, 'b')
    expect(c.update[0]).toMatchObject({ id: first.db[0].id, registration: 'YL-ABC', departureTimeLocal: '22:55', departureUtc: '2025-06-10T20:55:00Z', arrivalDateLocal: '2025-06-11' })
  })

  it('cancelled bookings never dedupe against flown flights (§11.7)', () => {
    const ref = loadRef()
    const { db } = importInto([], csv([base]), ref)
    const parsed = parseFr24Csv(csv([{ ...base, 'Flight number': '' }]), ref)
    parsed[0].input!.status = 'cancelled'
    expect(planImport(parsed, db, ref)[0].status).toBe('new')
  })

  it('handles real midnight, ICAO-only airfields, and bad rows', () => {
    const ref = loadRef()
    const rows = planImport(parseFr24Csv(csv([
      // §11.5 real midnight departure proven by arrival + duration
      { ...base, Date: '2025-08-01', 'Dep time': '00:00:00', 'Arr time': '02:15:00', Duration: '01:15:00' },
      // §11.12 ICAO-only airfield
      { Date: '2025-08-02', From: 'Denham (/EGLD)', To: 'London Gatwick (LGW/EGKK)', 'Dep time': '10:00:00', 'Arr time': '10:30:00' },
      { Date: 'bad', From: 'x', To: 'y' },
      { Date: '2025-08-03', From: 'Nowhere (ZZZ/ZZZZ)', To: 'London Gatwick (LGW/EGKK)' },
    ]), ref), [], ref)
    expect(rows[0].flight).toMatchObject({ departureTimeLocal: '00:00', departureUtc: '2025-07-31T22:00:00Z' })
    expect(rows[1]).toMatchObject({ status: 'new', flight: { originId: 'EGLD', durationMinutes: 30 } })
    expect(rows.slice(2).map((r) => r.status)).toEqual(['error', 'error'])
    expect(rows[3].errors[0]).toMatch(/unknown origin/)
  })
})

describe('manual entry helpers', () => {
  it('prefills from history, infers airline, and warns about duplicates', async () => {
    const { suggestFromHistory, airlineFromFlightNumber, findDuplicates } = await import('./manual')
    const ref = loadRef()
    const base = { Date: '2025-06-10', 'Flight number': 'XY123', From: 'Frankfurt (FRA/EDDF)', To: 'Riga (RIX/EVRA)', 'Dep time': '22:55:00', 'Arr time': '01:10:00' }
    const { db } = importInto([], csv([base, { ...base, Date: '2024-01-01' }]), ref)
    expect(suggestFromHistory(db, 'xy 123')).toMatchObject({ departureDateLocal: '2025-06-10', originId: 'EDDF' })
    expect(suggestFromHistory(db, 'XX1')).toBeNull()
    expect(airlineFromFlightNumber(ref, 'mm101', '2025-06-01')!.name).toBe('Peach Aviation')
    const input = { ...db[0], departureDateLocal: '2025-06-11', flightNumber: null }
    expect(findDuplicates(input, db, ref).map((f) => f.departureDateLocal)).toEqual(['2025-06-10'])
    expect(findDuplicates(input, db, ref, db[0].id)).toEqual([]) // editing itself is not a duplicate
  })
})

describe('agent-written inbox files', () => {
  it('accepts lenient codes, booking refs and cancelled status', async () => {
    const ref = loadRef()
    const text = [
      'Date,Flight number,From,To,Dep time,Arr time,Airline,Booking reference,Status,Note',
      '2027-02-01,ba 117,London Heathrow (LHR),JFK,08:20,11:05,BA,ab12cd,,From email: Your British Airways booking',
      '2027-02-03,SQ9001,(EGLL),Singapore Changi (WSSS),12:00,08:00,Singapore Airlines (SIA),,Cancelled,',
    ].join('\n')
    const rows = parseFr24Csv(text, ref, { source: 'email', sourceDetail: 'inbox/2027-01.csv' })
    expect(rows.map((r) => r.errors)).toEqual([[], []])
    expect(rows[0].input).toMatchObject({ flightNumber: 'BA117', originId: 'EGLL', destinationId: 'KJFK', airlineId: 'BAW', bookingReference: 'AB12CD', status: 'flown', source: 'email', departureTimeLocal: '08:20' })
    expect(rows[1].input).toMatchObject({ originId: 'EGLL', airlineId: 'SIA', status: 'cancelled' })

    // A cancellation email for an already-logged booking proposes replacing it (status → cancelled)
    const booked = importInto([], text.split('\n').slice(0, 1).concat('2027-02-03,SQ9001,LHR,SIN,12:00,08:00,SQ,,,').join('\n'), ref).db
    const plan = planImport(parseFr24Csv(text, ref), booked, ref)
    expect(plan[1]).toMatchObject({ status: 'conflict', action: 'replace', match: { id: booked[0].id } })
    const after = commitPlan(plan, ref, 'b2')
    expect(after.update).toMatchObject([{ id: booked[0].id, status: 'cancelled' }])
    expect(after.add.map((f) => f.flightNumber)).toEqual(['BA117'])

    // Undo puts the cancelled booking back the way it was, and removes what was added
    const local = new FlightDb('undo-replace-test')
    await local.flights.bulkPut(booked)
    await applyImport({ id: 'b2', createdAt: 'x', filename: 'inbox', added: 1, updated: 1, skipped: 0 }, after.add, after.update, after.newAirlines, local)
    expect((await local.flights.get(booked[0].id))!.status).toBe('cancelled')
    await undoImport('b2', local, '2027-03-01T00:00:00Z')
    expect(await local.flights.toArray()).toMatchObject([{ id: booked[0].id, status: booked[0].status, updatedAt: '2027-03-01T00:00:00Z' }])
    local.close()
  })
})
