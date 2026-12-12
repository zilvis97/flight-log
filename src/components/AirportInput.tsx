import { useId, useMemo, useState } from 'react'
import type { RefData } from '../domain/refdata'

const input = 'w-full rounded-md border border-zinc-300 bg-transparent px-2 py-1.5 text-sm dark:border-zinc-700'
const label = (ref: RefData, icao: string) => { const a = ref.airport(icao); return a ? `${a.iata ?? a.icao} · ${a.city || a.name}` : icao }

/** Type LHR, London or Heathrow. Enter/Tab picks the highlighted match. */
export function AirportInput({ refData: ref, value, onChange, placeholder, autoFocus }: { refData: RefData; value: string | null; onChange: (icao: string | null) => void; placeholder?: string; autoFocus?: boolean }) {
  const [text, setText] = useState<string | null>(null) // null = show selected value
  const [hi, setHi] = useState(0)
  const id = useId()
  const results = useMemo(() => (text ? ref.searchAirports(text, 8) : []), [text, ref])
  const pick = (icao: string) => { onChange(icao); setText(null); setHi(0) }
  const open = text !== null && results.length > 0
  return (
    <div className="relative">
      <input
        className={input} role="combobox" aria-expanded={open} aria-controls={id} autoComplete="off" autoFocus={autoFocus}
        placeholder={placeholder} value={text ?? (value ? label(ref, value) : '')}
        onFocus={(e) => e.target.select()}
        onChange={(e) => { setText(e.target.value); setHi(0); if (!e.target.value) onChange(null) }}
        onKeyDown={(e) => {
          // While typing a search, Enter must never submit the surrounding form.
          if (e.key === 'Enter' && text !== null && !open) { e.preventDefault(); return }
          if (!open) return
          if (e.key === 'ArrowDown') { e.preventDefault(); setHi((h) => Math.min(h + 1, results.length - 1)) }
          else if (e.key === 'ArrowUp') { e.preventDefault(); setHi((h) => Math.max(h - 1, 0)) }
          else if (e.key === 'Enter') { e.preventDefault(); pick(results[hi].icao) }
          else if (e.key === 'Escape') setText(null)
        }}
        onBlur={() => { if (open) pick(results[hi].icao); else setText(null) }}
      />
      {open && (
        <ul id={id} role="listbox" className="absolute z-20 mt-1 max-h-72 w-full min-w-72 overflow-auto rounded-md border border-zinc-200 bg-white py-1 text-sm shadow-lg dark:border-zinc-700 dark:bg-zinc-900">
          {results.map((a, i) => (
            <li key={a.icao} role="option" aria-selected={i === hi} onMouseDown={(e) => { e.preventDefault(); pick(a.icao) }} onMouseEnter={() => setHi(i)}
              className={`cursor-pointer px-2 py-1 ${i === hi ? 'bg-zinc-100 dark:bg-zinc-800' : ''}`}>
              <span className="font-medium tabular">{a.iata ?? a.icao}</span> <span className="text-zinc-500">{a.icao}</span> · {a.name}
              <div className="text-xs text-zinc-500">{a.city}{a.city ? ', ' : ''}{a.country} · {a.tz}</div>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
