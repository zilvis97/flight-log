import { describe, expect, it } from 'vitest'
import { deriveTimes, effectiveArrivalUtc } from './time'

describe('deriveTimes', () => {
  it('handles day offsets, DST and partial times', () => {
    // §11.1 overnight Berlin-time → Vilnius-time: 21:35 CEST → 00:05 EEST next day, 1h30
    expect(deriveTimes({ depDate: '2026-06-15', depTime: '21:35', arrTime: '00:05', durationMinutes: 90, depTz: 'Europe/Berlin', arrTz: 'Europe/Vilnius' })).toEqual({
      arrDate: '2026-06-16', depUtc: '2026-06-15T19:35:00Z', arrUtc: '2026-06-15T21:05:00Z', durationMinutes: 90, warnings: [],
    })
    // §11.10 westbound transpacific LAX→SYD lands two calendar days later
    const lax = deriveTimes({ depDate: '2026-03-01', depTime: '22:30', arrTime: '07:30', durationMinutes: null, depTz: 'America/Los_Angeles', arrTz: 'Australia/Sydney' })
    expect(lax.arrDate).toBe('2026-03-03')
    expect(lax.durationMinutes).toBe(14 * 60) // AEDT is UTC+11 in March
    // Eastbound across the date line lands the previous calendar day (HND 00:30 → HNL 12:30 day before)
    const hnd = deriveTimes({ depDate: '2026-03-03', depTime: '00:30', arrTime: '12:30', durationMinutes: 7 * 60, depTz: 'Asia/Tokyo', arrTz: 'Pacific/Honolulu' })
    expect(hnd.arrDate).toBe('2026-03-02')
    // Duration disambiguates: Qatar 19:55 → Singapore 08:45 next day
    expect(deriveTimes({ depDate: '2025-03-10', depTime: '19:55', arrTime: '08:45', durationMinutes: 470, depTz: 'Asia/Qatar', arrTz: 'Asia/Singapore' }).arrDate).toBe('2025-03-11')
    // Departure only + duration: arrival date derived, arrival instant left null (time unknown) but estimable
    const est = deriveTimes({ depDate: '2025-04-06', depTime: '06:00', arrTime: null, durationMinutes: 105, depTz: 'Australia/Brisbane', arrTz: 'Australia/Brisbane' })
    expect(est).toMatchObject({ arrDate: '2025-04-06', arrUtc: null, durationMinutes: 105 })
    expect(effectiveArrivalUtc({ departureUtc: est.depUtc, arrivalUtc: est.arrUtc, durationMinutes: 105 })).toBe('2025-04-05T21:45:00Z')
    // Arrival only + duration: arrival date picked so implied departure lands on the flight date
    expect(deriveTimes({ depDate: '2025-06-20', depTime: null, arrTime: '01:10', durationMinutes: 75, depTz: 'Europe/Berlin', arrTz: 'Europe/Vilnius' }).arrDate).toBe('2025-06-21')
    // Mismatched duration is flagged, not silently trusted
    expect(deriveTimes({ depDate: '2025-01-01', depTime: '10:00', arrTime: '12:00', durationMinutes: 60, depTz: 'UTC', arrTz: 'UTC' }).warnings[0]).toMatch(/duration/)
    // No times at all: nothing invented
    expect(deriveTimes({ depDate: '2025-01-01', depTime: null, arrTime: null, durationMinutes: 120, depTz: 'UTC', arrTz: 'UTC' })).toMatchObject({ depUtc: null, arrUtc: null, arrDate: null, durationMinutes: 120 })
  })
})
