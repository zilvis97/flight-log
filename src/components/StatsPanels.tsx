import { useState } from 'react'
import type { RefData } from '../domain/refdata'
import { KM_PER_MILE, MOON_KM, type Row, type Stats } from '../domain/stats'
import { code } from '../format'

const fmt = new Intl.NumberFormat('en')
const fmt1 = new Intl.NumberFormat('en', { maximumFractionDigits: 1 })
const fmt2 = new Intl.NumberFormat('en', { maximumFractionDigits: 2 })
const card = 'rounded-lg border border-zinc-200 bg-white p-4 dark:border-zinc-800 dark:bg-zinc-900'

/** Horizontal bar list: one series, direct-labelled values, unknown kept but recessive. */
function BarList({ rows, limit, unit = '' }: { rows: Row[]; limit?: number; unit?: string }) {
  const [all, setAll] = useState(false)
  const known = rows.filter((r) => r.key !== 'unknown')
  const unknown = rows.find((r) => r.key === 'unknown')
  const shown = limit && !all ? known.slice(0, limit) : known
  const max = Math.max(1, ...rows.map((r) => r.value))
  const total = rows.reduce((n, r) => n + r.value, 0) || 1
  const line = (r: Row, muted = false) => (
    <li key={r.key} className="grid grid-cols-[minmax(0,7.5rem)_1fr_auto] items-center gap-2 py-1 text-sm" title={`${r.label}${r.sub ? ` (${r.sub})` : ''}: ${fmt.format(r.value)}${unit} · ${Math.round((r.value / total) * 100)}%`}>
      <span className={`truncate ${muted ? 'text-zinc-400' : ''}`}>{r.label}{r.sub && <span className="ml-1 text-xs text-zinc-500">{r.sub}</span>}</span>
      <span className="h-1.5 rounded-full bg-zinc-100 dark:bg-zinc-800">
        <span className={`block h-full rounded-full ${muted ? 'bg-zinc-300 dark:bg-zinc-600' : 'bg-[#257de0] dark:bg-[#338ced]'}`} style={{ width: `${r.value ? Math.max(2, (r.value / max) * 100) : 0}%` }} />
      </span>
      <span className={`tabular text-right ${muted ? 'text-zinc-400' : 'font-medium'}`}>{fmt.format(r.value)}</span>
    </li>
  )
  return (
    <>
      <ul>{shown.map((r) => line(r))}{unknown && unknown.value > 0 && line(unknown, true)}</ul>
      {limit && known.length > limit && (
        <button onClick={() => setAll(!all)} className="mt-1 text-xs text-zinc-500 underline">{all ? 'Show top ' + limit : `Show all ${known.length}`}</button>
      )}
    </>
  )
}

function Panel({ title, count, children }: { title: string; count?: number; children: React.ReactNode }) {
  return (
    <section className={card}>
      <h3 className="mb-2 flex items-baseline justify-between text-xs font-semibold uppercase tracking-wide text-zinc-500">
        {title}{count != null && <span className="tabular normal-case tracking-normal">{fmt.format(count)} total</span>}
      </h3>
      {children}
    </section>
  )
}

export function StatsPanels({ s, refData: ref }: { s: Stats; refData: RefData }) {
  const hours = Math.floor(s.minutes / 60)
  const route = (f: NonNullable<Stats['longest']>) => `${f.flight.flightNumber ?? ''} ${code(ref, f.flight.originId)} → ${code(ref, f.flight.destinationId)} · ${fmt.format(Math.round(f.km))} km`.trim()
  const hero: [string, string, string][] = [
    [fmt.format(s.flights), 'flights', `${fmt.format(s.domestic)} domestic · ${fmt.format(s.international)} international`],
    [fmt.format(s.km), 'km', `${fmt.format(Math.round(s.km / KM_PER_MILE))} mi · ${fmt2.format(s.km / MOON_KM)}× to the Moon`],
    [`${fmt.format(hours)}h ${s.minutes % 60}m`, 'in the air', `${fmt1.format(s.minutes / 1440)} days${s.flightsWithoutDuration ? ` · ${s.flightsWithoutDuration} without duration` : ''}`],
    [fmt.format(s.airports.length), 'airports', `${fmt.format(s.countries.length)} countries · ${fmt.format(s.airlines.length)} airlines`],
  ]
  return (
    <div className="space-y-4">
      <dl className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {hero.map(([v, unit, sub]) => (
          <div key={unit} className={card}>
            <dt className="sr-only">{unit}</dt>
            <dd><span className="tabular text-3xl font-semibold tracking-tight">{v}</span> <span className="text-zinc-500">{unit}</span></dd>
            <dd className="mt-1 text-sm text-zinc-500">{sub}</dd>
          </div>
        ))}
      </dl>
      {s.longest && s.shortest && (
        <p className="text-sm text-zinc-500">Longest: <span className="text-zinc-800 dark:text-zinc-200">{route(s.longest)}</span> · Shortest: <span className="text-zinc-800 dark:text-zinc-200">{route(s.shortest)}</span></p>
      )}

      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Panel title="Class"><BarList rows={s.cabin} /></Panel>
        <Panel title="Seat"><BarList rows={s.seat} /></Panel>
        <Panel title="Reason"><BarList rows={s.reason} /></Panel>
        <Panel title="Continents"><BarList rows={s.continents} unit=" airport visits" /></Panel>
      </div>

      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        <Panel title="Top airports" count={s.airports.length}><BarList rows={s.airports} limit={7} unit=" visits" /></Panel>
        <Panel title="Top airlines" count={s.airlines.length}><BarList rows={s.airlines} limit={7} unit=" flights" /></Panel>
        <Panel title="Top aircraft" count={s.aircraft.length}><BarList rows={s.aircraft} limit={7} unit=" flights" /></Panel>
        <Panel title="Top routes" count={s.routes.length}><BarList rows={s.routes} limit={7} unit=" flights" /></Panel>
        <Panel title="Top countries" count={s.countries.length}><BarList rows={s.countries} limit={7} unit=" airport visits" /></Panel>
      </div>
    </div>
  )
}
