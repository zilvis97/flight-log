import { useMemo, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { useLiveQuery } from 'dexie-react-hooks'
import { db } from '../data/db'
import { useRefData } from '../data/refContext'
import { effectiveStatus } from '../domain/flight'
import { Badge, td, th } from '../components/ui'
import { airlineName, arrivalLabel, code, duration } from '../format'

export function FlightsPage() {
  const ref = useRefData()
  const flights = useLiveQuery(() => db.flights.orderBy('departureDateLocal').reverse().toArray(), [])
  const [q, setQ] = useState('')
  const [year, setYear] = useState('all')
  const [showCancelled, setShowCancelled] = useState(false)
  const [params, setParams] = useSearchParams()
  const airport = params.get('airport')
  const nav = useNavigate()

  const years = useMemo(() => [...new Set((flights ?? []).map((f) => f.departureDateLocal.slice(0, 4)))].sort().reverse(), [flights])
  const shown = useMemo(() => {
    const s = q.trim().toLowerCase()
    return (flights ?? []).filter((f) => {
      if (!showCancelled && f.status === 'cancelled') return false
      if (year !== 'all' && !f.departureDateLocal.startsWith(year)) return false
      if (airport && f.originId !== airport && f.destinationId !== airport) return false
      if (!s) return true
      const o = ref.airport(f.originId), d = ref.airport(f.destinationId)
      return [f.flightNumber, airlineName(ref, f.airlineId), o?.iata, o?.city, d?.iata, d?.city, f.registration, f.aircraftType, f.note].some((v) => v?.toLowerCase().includes(s))
    })
  }, [flights, q, year, showCancelled, ref, airport])

  if (!flights) return null
  if (!flights.length) return (
    <div className="py-16 text-center text-zinc-500">
      <p>No flights yet.</p>
      <Link to="/import" className="mt-2 inline-block underline">Import a myFlightradar24 CSV</Link> or <Link to="/flights/new" className="underline">add one by hand</Link>
    </div>
  )

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <h1 className="text-xl font-semibold">Flights <span className="tabular text-zinc-400">{shown.length}</span></h1>
        {airport && (
          <button onClick={() => setParams({})} className="rounded-full bg-zinc-200 px-2.5 py-0.5 text-sm dark:bg-zinc-800" title="Clear airport filter">
            {code(ref, airport)} · {ref.airport(airport)?.city} ✕
          </button>
        )}
        <span className="mr-auto" />
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search flight, airport, airline, reg…" className="w-64 rounded-md border border-zinc-300 bg-transparent px-2 py-1 text-sm dark:border-zinc-700" />
        <select value={year} onChange={(e) => setYear(e.target.value)} className="rounded-md border border-zinc-300 bg-transparent px-2 py-1 text-sm dark:border-zinc-700">
          <option value="all">All years</option>
          {years.map((y) => <option key={y}>{y}</option>)}
        </select>
        <label className="flex items-center gap-1 text-sm"><input type="checkbox" checked={showCancelled} onChange={(e) => setShowCancelled(e.target.checked)} />cancelled</label>
      </div>
      <div className="overflow-x-auto rounded-lg border border-zinc-200 dark:border-zinc-800">
        <table className="w-full text-sm">
          <thead className="bg-zinc-100 dark:bg-zinc-900"><tr>
            <th className={th}>Date</th><th className={th}>Flight</th><th className={th}>Route</th><th className={th}>Departs</th><th className={th}>Arrives</th>
            <th className={th}>Duration</th><th className={th}>Aircraft</th><th className={th}></th>
          </tr></thead>
          <tbody className="divide-y divide-zinc-200 dark:divide-zinc-800">
            {shown.map((f) => {
              const o = ref.airport(f.originId), d = ref.airport(f.destinationId)
              const st = effectiveStatus(f)
              return (
                <tr key={f.id} onClick={() => nav(`/flights/${f.id}`)} className="cursor-pointer hover:bg-zinc-100 dark:hover:bg-zinc-900">
                  <td className={`${td} tabular whitespace-nowrap`}>{f.departureDateLocal}</td>
                  <td className={td}><div className="font-medium">{f.flightNumber ?? <span className="text-zinc-400">—</span>}</div><div className="text-xs text-zinc-500">{airlineName(ref, f.airlineId) ?? ''}</div></td>
                  <td className={`${td} whitespace-nowrap`}><span title={o?.name}>{code(ref, f.originId)}</span> → <span title={d?.name}>{code(ref, f.destinationId)}</span><div className="text-xs text-zinc-500">{o?.city} → {d?.city}</div></td>
                  <td className={`${td} tabular whitespace-nowrap`}>{f.departureTimeLocal ?? <span className="text-zinc-400">time unknown</span>}<div className="text-xs text-zinc-500">{o?.tz}</div></td>
                  <td className={`${td} tabular whitespace-nowrap`}>{arrivalLabel(f) ?? <span className="text-zinc-400">time unknown</span>}<div className="text-xs text-zinc-500">{d?.tz}</div></td>
                  <td className={`${td} tabular`}>{duration(f.durationMinutes)}</td>
                  <td className={td}>{f.aircraftType ?? ''}<div className="text-xs text-zinc-500">{f.registration ?? ''}</div></td>
                  <td className={td}>{st !== 'flown' && <Badge tone={st}>{st}</Badge>}</td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
    </div>
  )
}
