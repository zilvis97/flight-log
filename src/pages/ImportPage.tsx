import { Fragment, useMemo, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { applyImport, db, undoImport, type ImportBatch } from '../data/db'
import { useRefData } from '../data/refContext'
import { parseFr24Csv } from '../domain/fr24'
import { commitPlan, planImport, summarize, type ImportRow, type RowAction, type RowStatus } from '../domain/importPlan'
import { Badge, Button, td, th } from '../components/ui'
import { airlineName, arrivalLabel, code, duration } from '../format'

const ACTIONS: Record<RowStatus, [RowAction, string][]> = {
  new: [['add', 'Add'], ['skip', 'Skip']],
  duplicate: [['skip', 'Skip'], ['merge', 'Fill missing fields'], ['add', 'Keep both']],
  conflict: [['skip', 'Keep existing'], ['replace', 'Replace'], ['add', 'Keep both']],
  error: [['skip', 'Skip']],
}
type Filter = RowStatus | 'all' | 'warnings'

export function ImportPage() {
  const ref = useRefData()
  const [filename, setFilename] = useState('')
  const [rows, setRows] = useState<ImportRow[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [filter, setFilter] = useState<Filter>('all')
  const [open, setOpen] = useState<number | null>(null)
  const [result, setResult] = useState<string | null>(null)
  const batches = useLiveQuery(() => db.batches.orderBy('createdAt').reverse().toArray(), [])

  async function onFile(file: File) {
    setError(null); setResult(null); setRows(null); setFilter('all')
    try {
      const text = await file.text()
      const existing = await db.flights.toArray()
      setFilename(file.name)
      setRows(planImport(parseFr24Csv(text, ref, { sourceDetail: file.name }), existing, ref))
    } catch (e) { setError(String(e instanceof Error ? e.message : e)) }
  }

  const update = (line: number, patch: Partial<ImportRow>) => setRows((rs) => rs!.map((r) => (r.line === line ? { ...r, ...patch } : r)))

  async function confirm() {
    if (!rows) return
    const id = crypto.randomUUID()
    const c = commitPlan(rows, ref, id)
    const batch: ImportBatch = { id, createdAt: new Date().toISOString(), filename, added: c.add.length, updated: c.update.length, skipped: rows.length - c.add.length - c.update.length }
    await applyImport(batch, c.add, c.update, c.newAirlines)
    setResult(`Imported ${filename}: ${batch.added} added, ${batch.updated} updated, ${batch.skipped} skipped.`)
    setRows(null)
  }

  const counts = rows ? summarize(rows) : null
  const shown = useMemo(() => rows?.filter((r) => filter === 'all' || (filter === 'warnings' ? r.warnings.length > 0 : r.status === filter)) ?? [], [rows, filter])
  const willWrite = rows?.filter((r) => r.action !== 'skip').length ?? 0

  return (
    <div className="space-y-6">
      <section>
        <h1 className="text-xl font-semibold">Import</h1>
        <p className="mt-1 text-sm text-zinc-500">myFlightradar24 CSV. Nothing is saved until you confirm.</p>
        <label className="mt-4 flex cursor-pointer flex-col items-center justify-center rounded-lg border-2 border-dashed border-zinc-300 p-8 text-sm text-zinc-500 hover:border-zinc-500 dark:border-zinc-700"
          onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); const f = e.dataTransfer.files[0]; if (f) onFile(f) }}>
          <span>Drop a CSV here or click to choose</span>
          <input type="file" accept=".csv,text/csv" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; if (f) onFile(f); e.target.value = '' }} />
        </label>
        {error && <p className="mt-3 text-sm text-red-600">{error}</p>}
        {result && <p className="mt-3 text-sm text-emerald-600">{result}</p>}
      </section>

      {rows && counts && (
        <section className="space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            {(['all', 'new', 'duplicate', 'conflict', 'error', 'warnings'] as Filter[]).map((f) => (
              <button key={f} onClick={() => setFilter(f)} className={`rounded-md px-2.5 py-1 text-sm ${filter === f ? 'bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-900' : 'bg-zinc-200/60 dark:bg-zinc-800'}`}>
                {f} <span className="tabular opacity-70">{f === 'all' ? rows.length : f === 'warnings' ? counts.warnings : counts[f]}</span>
              </button>
            ))}
            <div className="ml-auto flex gap-2">
              <Button variant="ghost" onClick={() => setRows(null)}>Cancel</Button>
              <Button onClick={confirm} disabled={!willWrite}>Import {willWrite} row{willWrite === 1 ? '' : 's'}</Button>
            </div>
          </div>
          <div className="overflow-x-auto rounded-lg border border-zinc-200 dark:border-zinc-800">
            <table className="w-full text-sm">
              <thead className="bg-zinc-100 dark:bg-zinc-900"><tr>
                <th className={th}>#</th><th className={th}>Status</th><th className={th}>Date</th><th className={th}>Flight</th><th className={th}>Route</th>
                <th className={th}>Times</th><th className={th}>Issues</th><th className={th}>Action</th>
              </tr></thead>
              <tbody className="divide-y divide-zinc-200 dark:divide-zinc-800">
                {shown.map((r) => {
                  const f = r.flight
                  const date = r.useSuggestedDate && r.suggestedDate ? r.suggestedDate : f?.departureDateLocal
                  return (
                    <Fragment key={r.line}>
                      <tr className={r.match ? 'cursor-pointer hover:bg-zinc-100 dark:hover:bg-zinc-900' : ''} onClick={() => r.match && setOpen(open === r.line ? null : r.line)}>
                        <td className={`${td} tabular text-zinc-400`}>{r.line}</td>
                        <td className={td}><Badge tone={r.status}>{r.status}</Badge></td>
                        <td className={`${td} tabular whitespace-nowrap`}>{date ?? r.input?.departureDateLocal ?? '—'}</td>
                        <td className={td}>{f ? <><div className="font-medium">{f.flightNumber ?? <span className="text-zinc-400">no number</span>}</div><div className="text-xs text-zinc-500">{airlineName(ref, f.airlineId) ?? ''}</div></> : null}</td>
                        <td className={`${td} whitespace-nowrap`}>{f ? `${code(ref, f.originId)} → ${code(ref, f.destinationId)}` : ''}</td>
                        <td className={`${td} tabular whitespace-nowrap`}>{f ? `${f.departureTimeLocal ?? '??:??'} – ${arrivalLabel(f) ?? '??:??'} · ${duration(f.durationMinutes)}` : ''}</td>
                        <td className={`${td} max-w-md text-xs`}>
                          {[...r.errors].map((e) => <div key={e} className="text-red-600">{e}</div>)}
                          {r.warnings.map((w) => <div key={w} className="text-amber-700 dark:text-amber-400">{w}</div>)}
                          {r.suggestedDate && (
                            <label className="mt-1 flex items-center gap-1" onClick={(e) => e.stopPropagation()}>
                              <input type="checkbox" checked={r.useSuggestedDate} onChange={(e) => update(r.line, { useSuggestedDate: e.target.checked })} />
                              use suggested date {r.suggestedDate}
                            </label>
                          )}
                          {r.match && r.diffs.length > 0 && <div className="text-zinc-500">{r.diffs.length} field{r.diffs.length > 1 ? 's' : ''} differ · click to compare</div>}
                        </td>
                        <td className={td} onClick={(e) => e.stopPropagation()}>
                          <select className="rounded border border-zinc-300 bg-transparent px-1 py-0.5 text-sm dark:border-zinc-700" value={r.action} disabled={r.status === 'error'}
                            onChange={(e) => update(r.line, { action: e.target.value as RowAction })}>
                            {ACTIONS[r.status].filter(([a]) => a !== 'merge' || r.diffs.some((d) => d.kind === 'adds')).map(([a, label]) => <option key={a} value={a}>{label}</option>)}
                          </select>
                        </td>
                      </tr>
                      {open === r.line && r.match && (
                        <tr className="bg-zinc-50 dark:bg-zinc-900/50"><td colSpan={8} className="px-4 py-3">
                          <table className="text-xs">
                            <thead><tr><th className={th}>Field</th><th className={th}>Existing</th><th className={th}>Incoming</th></tr></thead>
                            <tbody>{r.diffs.map((d) => (
                              <tr key={d.field}><td className={td}>{d.field}</td><td className={`${td} text-zinc-500`}>{String(d.existing ?? '—')}</td>
                                <td className={`${td} ${d.kind === 'adds' ? 'text-emerald-600' : 'text-amber-600'}`}>{String(d.incoming)}</td></tr>
                            ))}{!r.diffs.length && <tr><td className={td} colSpan={3}>Identical.</td></tr>}</tbody>
                          </table>
                        </td></tr>
                      )}
                    </Fragment>
                  )
                })}
              </tbody>
            </table>
          </div>
        </section>
      )}

      <section>
        <h2 className="text-sm font-semibold uppercase tracking-wide text-zinc-500">Import history</h2>
        {!batches?.length ? <p className="mt-2 text-sm text-zinc-500">No imports yet.</p> : (
          <ul className="mt-2 divide-y divide-zinc-200 rounded-lg border border-zinc-200 text-sm dark:divide-zinc-800 dark:border-zinc-800">
            {batches.map((b) => (
              <li key={b.id} className="flex items-center gap-3 px-3 py-2">
                <span className="tabular text-zinc-500">{new Date(b.createdAt).toLocaleString()}</span>
                <span className="font-medium">{b.filename}</span>
                <span className="text-zinc-500">{b.added} added · {b.updated} updated · {b.skipped} skipped</span>
                <Button variant="danger" className="ml-auto" onClick={() => { if (window.confirm(`Delete the ${b.added} flights added by ${b.filename}?`)) undoImport(b.id) }}>Undo</Button>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  )
}
