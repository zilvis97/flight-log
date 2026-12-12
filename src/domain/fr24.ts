import Papa from 'papaparse'
import type { CabinClass, FlightInput, FlightReason, FlightSource, SeatType } from './types'
import type { RefData } from './refdata'
import { airlineId } from './refdata'
import { deriveTimes } from './time'
import { normalizeFlightNumber, splitFlightNumber } from './flight'

export const FR24_COLUMNS = ['Date', 'Flight number', 'From', 'To', 'Dep time', 'Arr time', 'Duration', 'Airline', 'Aircraft', 'Registration', 'Seat number', 'Seat type', 'Flight class', 'Flight reason', 'Note', 'Dep_id', 'Arr_id', 'Airline_id', 'Aircraft_id'] as const

const SEAT: Record<string, SeatType> = { '1': 'window', '2': 'middle', '3': 'aisle' }
const CLASS: Record<string, CabinClass> = { '1': 'economy', '2': 'business', '3': 'first', '4': 'premium_economy', '5': 'private' }
const REASON: Record<string, FlightReason> = { '1': 'leisure', '2': 'business', '3': 'crew', '4': 'other' }

export interface ParsedRow {
  line: number // 1-based line in file (header = 1)
  raw: Record<string, string>
  input: FlightInput | null
  errors: string[]
  warnings: string[]
  /** Airline that should be created as a custom record if the row is imported. */
  newAirline?: { icao: string | null; iata: string | null; name: string }
}

/**
 * "Singapore / Changi (SIN/WSSS)" → {iata, icao, name}. Also "Scoot (TR/TGW)" and " (/)".
 * Lenient for hand/agent-written files: "Singapore (SIN)", "(WSSS)", or a bare "SIN".
 * A single code is classified by length: airports IATA 3 / ICAO 4, airlines IATA 2 / ICAO 3.
 */
export function parseCodes(s: string, kind: 'airport' | 'airline' = 'airport'): { name: string; iata: string | null; icao: string | null } {
  const str = (s ?? '').trim()
  const m = /^(.*?)\s*\(([^/()]*)\/([^/()]*)\)$/.exec(str)
  if (m) return { name: m[1].trim(), iata: m[2].trim().toUpperCase() || null, icao: m[3].trim().toUpperCase() || null }
  const single = /^(.*?)\s*\(([A-Za-z0-9]{2,4})\)$/.exec(str) ?? (/^[A-Za-z0-9]{2,4}$/.test(str) ? [str, '', str] : null)
  if (!single) return { name: str, iata: null, icao: null }
  const c = single[2].toUpperCase()
  const [iataLen, icaoLen] = kind === 'airport' ? [3, 4] : [2, 3]
  return { name: single[1].trim(), iata: c.length === iataLen ? c : null, icao: c.length === icaoLen ? c : null }
}

/** "Boeing 787-9 (B789)" → {name, type}; " ()" → nulls. */
export function parseAircraft(s: string): { name: string | null; type: string | null } {
  const m = /^(.*?)\s*\(([^()]*)\)\s*$/.exec(s ?? '')
  if (!m) return { name: (s ?? '').trim() || null, type: null }
  return { name: m[1].trim() || null, type: m[2].trim() || null }
}

const hhmm = (s: string | undefined): string | null => {
  const m = /^(\d{1,2}):(\d{2})(?::\d{2})?$/.exec((s ?? '').trim())
  return m ? `${m[1].padStart(2, '0')}:${m[2]}` : null
}
const minutes = (s: string | undefined): number | null => {
  const m = /^(\d{1,3}):(\d{2})(?::\d{2})?$/.exec((s ?? '').trim())
  if (!m) return null
  const v = Number(m[1]) * 60 + Number(m[2])
  return v > 0 ? v : null
}
const blank = (s: string | undefined) => (s ?? '').trim() || null

export interface ParseOptions { sourceDetail?: string; source?: FlightSource }

/**
 * myFlightradar24 CSV, plus optional extra columns for files written by hand or by an email agent:
 * "Booking reference" (or "PNR") and "Status" ("cancelled").
 */
export function parseFr24Csv(text: string, ref: RefData, opts: ParseOptions = {}): ParsedRow[] {
  const res = Papa.parse<Record<string, string>>(text.replace(/^﻿/, ''), { header: true, skipEmptyLines: true })
  const missing = ['Date', 'From', 'To'].filter((c) => !res.meta.fields?.includes(c))
  if (missing.length) throw new Error(`Not a myFlightradar24 CSV: missing columns ${missing.join(', ')}`)
  return res.data.map((raw, i) => parseRow(raw, i + 2, ref, opts.sourceDetail ?? null, opts.source ?? 'csv_import'))
}

function parseRow(raw: Record<string, string>, line: number, ref: RefData, sourceDetail: string | null, source: FlightSource): ParsedRow {
  const errors: string[] = []
  const warnings: string[] = []
  const date = (raw['Date'] ?? '').trim()
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return { line, raw, input: null, errors: [`invalid date "${date}"`], warnings }

  const from = parseCodes(raw['From'])
  const to = parseCodes(raw['To'])
  const origin = ref.resolveAirport(from, date)
  const dest = ref.resolveAirport(to, date)
  if (!origin) errors.push(`unknown origin airport ${raw['From']}`)
  if (!dest) errors.push(`unknown destination airport ${raw['To']}`)
  if (origin && from.icao && origin.icao !== from.icao) warnings.push(`${from.iata ?? from.icao} resolved to ${origin.iata ?? origin.icao} (code change)`)
  if (dest && to.icao && dest.icao !== to.icao) warnings.push(`${to.iata ?? to.icao} resolved to ${dest.iata ?? dest.icao} (code change)`)

  const flightNumber = normalizeFlightNumber(raw['Flight number'])
  const al = parseCodes(raw['Airline'], 'airline')
  let airline = null as ReturnType<RefData['resolveAirline']>['airline']
  let newAirline: ParsedRow['newAirline']
  const hasHint = al.icao || al.iata || al.name
  if (hasHint) {
    const r = ref.resolveAirline(al, date)
    airline = r.airline
    if (r.note && airline) warnings.push(`airline: ${r.note}; using ${airline.name}`)
    if (!airline && r.ambiguous.length) warnings.push(`airline ${al.iata} is ambiguous (${r.ambiguous.map((a) => a.name).join(', ')})`)
    else if (!airline && al.name && (al.icao || al.iata)) newAirline = { icao: al.icao, iata: al.iata, name: al.name }
  }
  if (!airline && !newAirline) {
    const p = splitFlightNumber(flightNumber)
    if (p) {
      const r = ref.resolveAirline(p, date)
      if (r.airline) airline = r.airline
    }
  }

  const ac = parseAircraft(raw['Aircraft'])
  const duration = minutes(raw['Duration'])
  let depTime = hhmm(raw['Dep time'])
  let arrTime = hhmm(raw['Arr time'])
  // 00:00 means "unknown" in FR24 exports, unless the other time + duration prove it is a real midnight.
  if (origin && dest) {
    const consistent = (dep: string, arr: string) => {
      if (duration == null) return false
      const r = deriveTimes({ depDate: date, depTime: dep, arrTime: arr, durationMinutes: duration, depTz: origin.tz, arrTz: dest.tz })
      return r.arrUtc != null && r.durationMinutes != null && Math.abs(r.durationMinutes - duration) <= 5
    }
    const depMid = depTime === '00:00'
    const arrMid = arrTime === '00:00'
    if (depMid && arrMid) { depTime = null; arrTime = null }
    else if (depMid) depTime = arrTime && consistent('00:00', arrTime) ? '00:00' : null
    else if (arrMid) arrTime = depTime && consistent(depTime, '00:00') ? '00:00' : null
  }

  const noteParts = [blank(raw['Note'])]
  const reasonRaw = (raw['Flight reason'] ?? '').trim()
  if (reasonRaw && reasonRaw !== '0' && !REASON[reasonRaw]) noteParts.push(`[FR24 flight reason: ${reasonRaw}]`)

  if (errors.length) return { line, raw, input: null, errors, warnings }
  return {
    line,
    raw,
    errors,
    warnings,
    newAirline,
    input: {
      status: /^cancell?ed$/i.test((raw['Status'] ?? '').trim()) ? 'cancelled' : 'flown', // flown/upcoming is derived from date
      flightNumber,
      airlineId: airline?.id ?? (newAirline ? airlineId(newAirline) : null),
      originId: origin!.icao,
      destinationId: dest!.icao,
      departureDateLocal: date,
      departureTimeLocal: depTime,
      arrivalTimeLocal: arrTime,
      durationMinutes: duration,
      aircraftType: ac.type,
      aircraftName: ac.name,
      registration: blank(raw['Registration'])?.toUpperCase() ?? null,
      seatNumber: blank(raw['Seat number']),
      seatType: SEAT[(raw['Seat type'] ?? '').trim()] ?? null,
      cabinClass: CLASS[(raw['Flight class'] ?? '').trim()] ?? null,
      reason: REASON[reasonRaw] ?? null,
      bookingReference: blank(raw['Booking reference'] ?? raw['Booking ref'] ?? raw['PNR'])?.toUpperCase() ?? null,
      note: noteParts.filter(Boolean).join(' ') || null,
      source,
      sourceDetail,
    },
  }
}
