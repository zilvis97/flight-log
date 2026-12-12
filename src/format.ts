import type { RefData } from './domain/refdata'
import type { Flight } from './domain/types'
import { fmtDur } from './domain/time'

export const code = (ref: RefData, id: string) => { const a = ref.airport(id); return a?.iata ?? a?.icao ?? id }
export const airlineName = (ref: RefData, id: string | null) => ref.airline(id)?.name ?? null
export const duration = (m: number | null) => (m == null ? '—' : fmtDur(m))

const countryNames = new Intl.DisplayNames(['en'], { type: 'region' })
export const country = (iso2: string) => { try { return countryNames.of(iso2) ?? iso2 } catch { return iso2 } }

/** "21:35" + "+1" when arrival is on another calendar day. */
export function arrivalLabel(f: Pick<Flight, 'arrivalTimeLocal' | 'arrivalDateLocal' | 'departureDateLocal'>) {
  if (!f.arrivalTimeLocal) return null
  if (!f.arrivalDateLocal || f.arrivalDateLocal === f.departureDateLocal) return f.arrivalTimeLocal
  const d = Math.round((Date.parse(f.arrivalDateLocal) - Date.parse(f.departureDateLocal)) / 86400000)
  return `${f.arrivalTimeLocal} ${d > 0 ? '+' : ''}${d}`
}
