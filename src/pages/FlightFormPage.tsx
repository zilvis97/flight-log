import { useEffect, useMemo, useState, type FormEvent, type ReactNode } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { useLiveQuery } from 'dexie-react-hooks'
import { db, deleteFlight, saveFlight } from '../data/db'
import { useRefData } from '../data/refContext'
import { AirportInput } from '../components/AirportInput'
import { Button } from '../components/ui'
import { deriveTimes, fmtDur } from '../domain/time'
import { normalizeFlightNumber } from '../domain/flight'
import { toFlight } from '../domain/importPlan'
import { airlineFromFlightNumber, findDuplicates, suggestFromHistory } from '../domain/manual'
import type { CabinClass, Flight, FlightInput, FlightReason, SeatType } from '../domain/types'
import { code } from '../format'

const input = 'w-full rounded-md border border-zinc-300 bg-transparent px-2 py-1.5 text-sm dark:border-zinc-700'
const today = () => new Date().toISOString().slice(0, 10)

interface Form {
  flightNumber: string; date: string; origin: string | null; dest: string | null; dep: string; arr: string; duration: string
  airline: string; aircraftType: string; registration: string; seatNumber: string; seatType: string; cabinClass: string; reason: string
  bookingReference: string; note: string; cancelled: boolean
}
const empty = (): Form => ({ flightNumber: '', date: today(), origin: null, dest: null, dep: '', arr: '', duration: '', airline: '', aircraftType: '', registration: '', seatNumber: '', seatType: '', cabinClass: '', reason: '', bookingReference: '', note: '', cancelled: false })

const fromFlight = (f: Flight, ref: ReturnType<typeof useRefData>): Form => ({
  flightNumber: f.flightNumber ?? '', date: f.departureDateLocal, origin: f.originId, dest: f.destinationId, dep: f.departureTimeLocal ?? '', arr: f.arrivalTimeLocal ?? '',
  duration: f.durationMinutes != null && !(f.departureTimeLocal && f.arrivalTimeLocal) ? `${Math.floor(f.durationMinutes / 60)}:${String(f.durationMinutes % 60).padStart(2, '0')}` : '',
  airline: ref.airline(f.airlineId)?.iata ?? ref.airline(f.airlineId)?.icao ?? ref.airline(f.airlineId)?.name ?? '', aircraftType: f.aircraftType ?? '', registration: f.registration ?? '',
  seatNumber: f.seatNumber ?? '', seatType: f.seatType ?? '', cabinClass: f.cabinClass ?? '', reason: f.reason ?? '', bookingReference: f.bookingReference ?? '', note: f.note ?? '', cancelled: f.status === 'cancelled',
})

const parseDur = (s: string) => { const m = /^(\d{1,2})[:h ]?(\d{2})?m?$/.exec(s.trim()); return m ? Number(m[1]) * 60 + Number(m[2] ?? 0) : null }
const nul = (s: string) => s.trim() || null

function Field({ label, hint, children, className = '' }: { label: string; hint?: ReactNode; children: ReactNode; className?: string }) {
  return <label className={`block text-sm ${className}`}><span className="mb-1 block text-zinc-600 dark:text-zinc-400">{label}</span>{children}{hint && <span className="mt-1 block text-xs text-zinc-500">{hint}</span>}</label>
}

export function FlightFormPage() {
  const ref = useRefData()
  const nav = useNavigate()
  const { id } = useParams()
  const flights = useLiveQuery(() => db.flights.toArray(), [])
  const editing = flights?.find((f) => f.id === id) ?? null
  const [form, setForm] = useState<Form>(empty)
  const [loaded, setLoaded] = useState(!id)
  const [prefilled, setPrefilled] = useState<string | null>(null)
  const [confirmDup, setConfirmDup] = useState(false)
  const set = <K extends keyof Form>(k: K, v: Form[K]) => setForm((f) => ({ ...f, [k]: v }))

  useEffect(() => { if (id && editing && !loaded) { setForm(fromFlight(editing, ref)); setLoaded(true) } }, [id, editing, loaded, ref])

  // Flight number → prefill route/times from your own history (new flights only).
  function onFlightNumberBlur() {
    if (id || !flights) return
    const h = suggestFromHistory(flights, form.flightNumber)
    if (!h || (form.origin && form.dest)) return
    setForm((f) => ({ ...f, origin: h.originId, dest: h.destinationId, dep: f.dep || h.departureTimeLocal || '', arr: f.arr || h.arrivalTimeLocal || '', aircraftType: f.aircraftType || h.aircraftType || '' }))
    setPrefilled(`Filled route and times from your ${h.flightNumber} on ${h.departureDateLocal}`)
  }

  const o = form.origin ? ref.airport(form.origin) : undefined
  const d = form.dest ? ref.airport(form.dest) : undefined
  const airline = useMemo(() => {
    const t = form.airline.trim()
    if (!t) return airlineFromFlightNumber(ref, form.flightNumber, form.date)
    const up = t.toUpperCase()
    return ref.resolveAirline(/^[A-Z0-9]{2}$/.test(up) ? { iata: up } : /^[A-Z]{3}$/.test(up) ? { icao: up } : { name: t }, form.date).airline
  }, [form.airline, form.flightNumber, form.date, ref])

  const durationMin = parseDur(form.duration)
  const preview = o && d && /^\d{4}-\d{2}-\d{2}$/.test(form.date)
    ? deriveTimes({ depDate: form.date, depTime: nul(form.dep), arrTime: nul(form.arr), durationMinutes: durationMin, depTz: o.tz, arrTz: d.tz })
    : null

  const flightInput: FlightInput | null = o && d ? {
    status: form.cancelled ? 'cancelled' : 'flown',
    flightNumber: normalizeFlightNumber(form.flightNumber), airlineId: airline?.id ?? null, originId: o.icao, destinationId: d.icao,
    departureDateLocal: form.date, departureTimeLocal: nul(form.dep), arrivalTimeLocal: nul(form.arr), durationMinutes: durationMin,
    aircraftType: nul(form.aircraftType)?.toUpperCase() ?? null, aircraftName: editing?.aircraftType === nul(form.aircraftType)?.toUpperCase() ? editing?.aircraftName ?? null : null,
    registration: nul(form.registration)?.toUpperCase() ?? null, seatNumber: nul(form.seatNumber)?.toUpperCase() ?? null,
    seatType: (nul(form.seatType) as SeatType) ?? null, cabinClass: (nul(form.cabinClass) as CabinClass) ?? null, reason: (nul(form.reason) as FlightReason) ?? null,
    bookingReference: nul(form.bookingReference)?.toUpperCase() ?? null, note: nul(form.note),
    source: editing?.source ?? 'manual', sourceDetail: editing?.sourceDetail ?? null,
  } : null
  const dups = useMemo(() => (flightInput && flights ? findDuplicates(flightInput, flights, ref, id) : []), [flightInput, flights, ref, id])

  async function submit(e: FormEvent) {
    e.preventDefault()
    if (!flightInput) return
    if (dups.length && !confirmDup) { setConfirmDup(true); return }
    const { flight } = toFlight(flightInput, ref, editing?.id ?? crypto.randomUUID(), editing?.importBatchId ?? null)
    await saveFlight(editing ? { ...flight, createdAt: editing.createdAt } : flight)
    if (editing) nav(-1)
    else { setForm({ ...empty(), date: form.date }); setPrefilled(`Saved ${flight.flightNumber ?? ''} ${code(ref, flight.originId)} → ${code(ref, flight.destinationId)}. Add another or go back.`); setConfirmDup(false) }
  }

  if (id && flights && !editing) return <p className="text-zinc-500">Flight not found. <Link className="underline" to="/flights">Back to flights</Link></p>
  if (!loaded) return null

  return (
    <form onSubmit={submit} className="max-w-3xl space-y-5">
      <h1 className="text-xl font-semibold">{editing ? 'Edit flight' : 'Add flight'}</h1>

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Field label="Flight number" hint={airline ? airline.name : form.flightNumber ? 'airline unknown' : 'e.g. BA117'}>
          <input className={input} autoFocus={!editing} value={form.flightNumber} onChange={(e) => set('flightNumber', e.target.value)} onBlur={onFlightNumberBlur} placeholder="BA117" />
        </Field>
        <Field label="Date (local, at departure)"><input className={input} type="date" required value={form.date} onChange={(e) => set('date', e.target.value)} /></Field>
        <Field label="From" hint={o?.tz}><AirportInput refData={ref} value={form.origin} onChange={(v) => set('origin', v)} placeholder="LHR, London, Heathrow" /></Field>
        <Field label="To" hint={d?.tz}><AirportInput refData={ref} value={form.dest} onChange={(v) => set('dest', v)} placeholder="JFK, New York" /></Field>
      </div>

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Field label="Departs (local)" hint={o && form.dep ? `${form.dep} ${o.tz}` : 'leave empty if unknown'}><input className={input} type="time" value={form.dep} onChange={(e) => set('dep', e.target.value)} /></Field>
        <Field label="Arrives (local)" hint={d && form.arr ? `${form.arr} ${d.tz}` : 'leave empty if unknown'}><input className={input} type="time" value={form.arr} onChange={(e) => set('arr', e.target.value)} /></Field>
        <Field label="Duration" hint="only if a time is unknown, e.g. 2:35"><input className={input} value={form.duration} onChange={(e) => set('duration', e.target.value)} placeholder="h:mm" /></Field>
        <div className="self-end rounded-md bg-zinc-100 px-3 py-2 text-sm dark:bg-zinc-900" aria-live="polite">
          {preview ? (
            <>
              <div className="tabular font-medium">{preview.durationMinutes != null ? fmtDur(preview.durationMinutes) : 'duration —'}</div>
              <div className="text-xs text-zinc-500">{preview.arrDate ? `arrives ${preview.arrDate}${preview.arrDate !== form.date ? ' (next day' + (preview.arrDate > form.date ? '' : ' before') + ')' : ''}` : 'arrival date unknown'}</div>
            </>
          ) : <span className="text-zinc-500">Pick airports to preview</span>}
        </div>
      </div>
      {preview?.warnings.map((w) => <p key={w} className="text-sm text-amber-700 dark:text-amber-400">{w}</p>)}

      <details className="rounded-lg border border-zinc-200 p-3 dark:border-zinc-800" open={!!editing}>
        <summary className="cursor-pointer text-sm font-medium">More details</summary>
        <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-4">
          <Field label="Airline (code or name)" hint={airline?.name}><input className={input} value={form.airline} onChange={(e) => set('airline', e.target.value)} placeholder="from flight number" /></Field>
          <Field label="Aircraft type" hint="ICAO, e.g. B789"><input className={input} value={form.aircraftType} onChange={(e) => set('aircraftType', e.target.value)} /></Field>
          <Field label="Registration"><input className={input} value={form.registration} onChange={(e) => set('registration', e.target.value)} placeholder="G-XLEA" /></Field>
          <Field label="Booking ref"><input className={input} value={form.bookingReference} onChange={(e) => set('bookingReference', e.target.value)} /></Field>
          <Field label="Seat"><input className={input} value={form.seatNumber} onChange={(e) => set('seatNumber', e.target.value)} placeholder="32A" /></Field>
          <Field label="Seat type"><select className={input} value={form.seatType} onChange={(e) => set('seatType', e.target.value)}><option value="">—</option><option value="window">Window</option><option value="middle">Middle</option><option value="aisle">Aisle</option></select></Field>
          <Field label="Class"><select className={input} value={form.cabinClass} onChange={(e) => set('cabinClass', e.target.value)}><option value="">—</option><option value="economy">Economy</option><option value="premium_economy">Premium economy</option><option value="business">Business</option><option value="first">First</option><option value="private">Private</option></select></Field>
          <Field label="Reason"><select className={input} value={form.reason} onChange={(e) => set('reason', e.target.value)}><option value="">—</option><option value="leisure">Leisure</option><option value="business">Business</option><option value="crew">Crew</option><option value="other">Other</option></select></Field>
          <Field label="Note" className="col-span-2 sm:col-span-3"><input className={input} value={form.note} onChange={(e) => set('note', e.target.value)} /></Field>
          <label className="flex items-end gap-2 pb-2 text-sm"><input type="checkbox" checked={form.cancelled} onChange={(e) => set('cancelled', e.target.checked)} />Cancelled</label>
        </div>
      </details>

      {prefilled && <p className="text-sm text-emerald-700 dark:text-emerald-400">{prefilled}</p>}
      {dups.length > 0 && (
        <div className="rounded-md border border-amber-300 bg-amber-50 p-3 text-sm dark:border-amber-900 dark:bg-amber-950/40">
          Looks like a flight you already logged:
          <ul className="mt-1 list-disc pl-5">{dups.map((f) => <li key={f.id}><Link className="underline" to={`/flights/${f.id}`}>{f.departureDateLocal} {f.flightNumber ?? ''} {code(ref, f.originId)} → {code(ref, f.destinationId)}</Link></li>)}</ul>
          {confirmDup && <p className="mt-1 font-medium">Press Save again to keep both.</p>}
        </div>
      )}

      <div className="flex gap-2">
        <Button type="submit" disabled={!flightInput}>{editing ? 'Save changes' : confirmDup ? 'Save anyway' : 'Save flight'}</Button>
        <Button type="button" variant="ghost" onClick={() => nav(-1)}>Cancel</Button>
        {editing && <Button type="button" variant="danger" className="ml-auto" onClick={async () => { if (window.confirm('Delete this flight?')) { await deleteFlight(editing.id); nav('/flights') } }}>Delete</Button>}
      </div>
    </form>
  )
}
