import { DateTime } from 'luxon'

export interface TimeInput {
  depDate: string
  depTime: string | null
  arrTime: string | null
  arrDate?: string | null
  durationMinutes: number | null
  depTz: string
  arrTz: string
}
export interface TimeResult {
  arrDate: string | null
  depUtc: string | null
  arrUtc: string | null
  durationMinutes: number | null
  warnings: string[]
}

const local = (date: string, time: string, tz: string) => DateTime.fromISO(`${date}T${time}`, { zone: tz })
const addDays = (date: string, n: number) => DateTime.fromISO(date, { zone: 'utc' }).plus({ days: n }).toISODate()!
const iso = (d: DateTime) => d.toUTC().toISO({ suppressMilliseconds: true })!
const MAX_FLIGHT_MIN = 22 * 60
const TOLERANCE_MIN = 15

export function dayDiff(a: string, b: string): number {
  return Math.round(DateTime.fromISO(b, { zone: 'utc' }).diff(DateTime.fromISO(a, { zone: 'utc' }), 'days').days)
}
export { addDays }

/**
 * Local times + airport tz are the source of truth; UTC and arrival date are derived.
 * Arrival day offset (-1..+2) is chosen so the elapsed time matches the duration (when known)
 * or is the smallest positive plausible gap.
 */
export function deriveTimes(t: TimeInput): TimeResult {
  const warnings: string[] = []
  const dep = t.depTime ? local(t.depDate, t.depTime, t.depTz) : null
  const dur = t.durationMinutes
  if (dep && !dep.isValid) return { arrDate: null, depUtc: null, arrUtc: null, durationMinutes: dur, warnings: [`invalid departure time ${t.depTime}`] }

  if (t.arrTime) {
    const offsets = t.arrDate ? [dayDiff(t.depDate, t.arrDate)] : [0, 1, 2, -1]
    let best: { off: number; arr: DateTime; score: number; gap: number | null } | null = null
    for (const off of offsets) {
      const arr = local(addDays(t.depDate, off), t.arrTime, t.arrTz)
      if (!arr.isValid) continue
      let score: number
      let gap: number | null = null
      if (dep) {
        gap = arr.diff(dep, 'minutes').minutes
        if (!t.arrDate && (gap <= 0 || gap > MAX_FLIGHT_MIN)) continue
        score = dur != null ? Math.abs(gap - dur) : gap
      } else if (dur != null) {
        const impliedDep = arr.minus({ minutes: dur }).setZone(t.depTz)
        score = impliedDep.toISODate() === t.depDate ? Math.abs(off) : 10_000 + Math.abs(off)
      } else {
        score = off === 0 ? 0 : 10_000 // no way to know; assume same day only if nothing else
      }
      if (!best || score < best.score) best = { off, arr, score, gap }
    }
    if (!best) return { arrDate: null, depUtc: dep ? iso(dep) : null, arrUtc: null, durationMinutes: dur, warnings: ['arrival time is not plausible for this departure'] }
    if (!dep && dur == null) {
      return { arrDate: null, depUtc: null, arrUtc: null, durationMinutes: null, warnings }
    }
    if (best.gap != null && dur != null && Math.abs(best.gap - dur) > TOLERANCE_MIN) {
      warnings.push(`times imply ${fmtDur(best.gap)} but duration says ${fmtDur(dur)}`)
    }
    if (best.gap != null && best.gap <= 0) warnings.push('arrival is before departure')
    return {
      arrDate: addDays(t.depDate, best.off),
      depUtc: dep ? iso(dep) : null,
      arrUtc: iso(best.arr),
      durationMinutes: best.gap != null ? Math.round(best.gap) : dur,
      warnings,
    }
  }

  if (dep && dur != null) {
    const arr = dep.plus({ minutes: dur }).setZone(t.arrTz)
    return { arrDate: arr.toISODate(), depUtc: iso(dep), arrUtc: null, durationMinutes: dur, warnings }
  }
  return { arrDate: t.arrDate ?? null, depUtc: dep ? iso(dep) : null, arrUtc: null, durationMinutes: dur, warnings }
}

export function fmtDur(min: number): string {
  const m = Math.round(Math.abs(min))
  return `${min < 0 ? '-' : ''}${Math.floor(m / 60)}h${String(m % 60).padStart(2, '0')}`
}

/** Best-known arrival instant: exact if arrival time known, else departure + duration. */
export function effectiveArrivalUtc(f: { departureUtc: string | null; arrivalUtc: string | null; durationMinutes: number | null }): string | null {
  if (f.arrivalUtc) return f.arrivalUtc
  if (f.departureUtc && f.durationMinutes != null) return iso(DateTime.fromISO(f.departureUtc).plus({ minutes: f.durationMinutes }))
  return null
}
