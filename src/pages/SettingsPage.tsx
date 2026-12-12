import { useMemo, useState, useSyncExternalStore, type FormEvent } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { applyDedupe, db } from '../data/db'
import { useRefData } from '../data/refContext'
import { planDedupe } from '../domain/dedupe'
import { loadConfig, sync } from '../data/syncManager'
import { parseSnapshot, serializeSnapshot } from '../domain/snapshot'
import { Button } from '../components/ui'

const input = 'w-full rounded-md border border-zinc-300 bg-transparent px-2 py-1.5 text-sm dark:border-zinc-700'

export function useSyncStatus() { return useSyncExternalStore(sync.subscribe, sync.getStatus) }

export function SettingsPage() {
  const status = useSyncStatus()
  const cfg = loadConfig()
  const [form, setForm] = useState({ owner: cfg?.owner ?? '', repo: cfg?.repo ?? 'flight-log-data', path: cfg?.path ?? 'flights.json', token: '' })
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const ref = useRefData()
  const flights = useLiveQuery(() => db.flights.toArray(), [])
  const dupes = useMemo(() => (flights ? planDedupe(flights, ref) : null), [flights, ref])

  /** Merge duplicates and push the result (tombstones remove them on other devices too). */
  async function mergeDuplicates(): Promise<number> {
    const plan = planDedupe(await db.flights.toArray(), ref)
    await applyDedupe(plan)
    if (plan.remove.length && sync.getStatus().state !== 'off') await sync.syncNow()
    return plan.remove.length
  }

  async function connect(e: FormEvent) {
    e.preventDefault()
    setBusy(true); setMsg(null)
    try {
      const desc = await sync.connect({ ...form, owner: form.owner.trim(), repo: form.repo.trim(), path: form.path.trim() || 'flights.json', token: form.token.trim() })
      // The same flights imported here and on another device have different ids: fold them together.
      const merged = await mergeDuplicates()
      setMsg({ ok: true, text: `Connected to ${desc}${merged ? `; merged ${merged} duplicate flights` : ''}` })
      setForm((f) => ({ ...f, token: '' }))
    } catch (err) { setMsg({ ok: false, text: err instanceof Error ? err.message : String(err) }) }
    setBusy(false)
  }

  async function backup() {
    const text = serializeSnapshot(await db.snapshot())
    const a = document.createElement('a')
    a.href = URL.createObjectURL(new Blob([text], { type: 'application/json' }))
    a.download = `flightlog-backup-${new Date().toISOString().slice(0, 10)}.json`
    a.click()
    URL.revokeObjectURL(a.href)
  }

  async function restore(file: File) {
    try {
      const merged = await db.mergeIn(parseSnapshot(await file.text()))
      sync.schedule(0)
      setMsg({ ok: true, text: `Merged backup: ${merged.flights.length} flights now` })
    } catch (err) { setMsg({ ok: false, text: err instanceof Error ? err.message : String(err) }) }
  }

  return (
    <div className="max-w-2xl space-y-8">
      <h1 className="text-xl font-semibold">Settings</h1>

      <section className="space-y-3">
        <h2 className="font-semibold">GitHub sync</h2>
        <p className="text-sm text-zinc-500">
          Your flights live in this browser and are synced to a JSON file in a <b>private</b> GitHub repo, which gives you a backup,
          version history, and the same data on every device. The token is stored only in this browser.
        </p>

        {status.state !== 'off' ? (
          <div className="space-y-2 rounded-lg border border-zinc-200 p-3 text-sm dark:border-zinc-800">
            <div>Repo: <b>{status.repo}</b> · {cfg?.path}</div>
            <div className="text-zinc-500">
              {status.state === 'syncing' ? 'Syncing…' : status.lastSyncAt ? `Last sync ${new Date(status.lastSyncAt).toLocaleString()}` : 'Not synced yet'}
              {status.message && <> · <span className={status.state === 'error' ? 'text-red-600' : ''}>{status.message}</span></>}
            </div>
            <div className="flex gap-2">
              <Button onClick={() => sync.syncNow()} disabled={status.state === 'syncing'}>Sync now</Button>
              <Button variant="danger" onClick={() => { if (window.confirm('Disconnect? Local data stays; the token is removed from this browser.')) sync.disconnect() }}>Disconnect</Button>
            </div>
          </div>
        ) : (
          <>
            <details className="rounded-lg border border-zinc-200 p-3 text-sm dark:border-zinc-800">
              <summary className="cursor-pointer font-medium">One-time setup (2 minutes)</summary>
              <ol className="mt-2 list-decimal space-y-1 pl-5 text-zinc-600 dark:text-zinc-400">
                <li>Create a <b>private</b> repo, e.g. <code>flight-log-data</code> (<a className="underline" href="https://github.com/new" target="_blank" rel="noreferrer">github.com/new</a>).</li>
                <li>Create a <a className="underline" href="https://github.com/settings/personal-access-tokens/new" target="_blank" rel="noreferrer">fine-grained token</a>:
                  Repository access → <i>Only select repositories</i> → that repo; Permissions → <i>Contents: Read and write</i>. Pick a long expiry.</li>
                <li>Paste it below. Repeat step 3 on each device (phone, laptop).</li>
              </ol>
            </details>
            <form onSubmit={connect} className="grid grid-cols-2 gap-3">
              <label className="text-sm">Owner<input className={input} required value={form.owner} onChange={(e) => setForm({ ...form, owner: e.target.value })} placeholder="your-username" /></label>
              <label className="text-sm">Private repo<input className={input} required value={form.repo} onChange={(e) => setForm({ ...form, repo: e.target.value })} /></label>
              <label className="text-sm">File path<input className={input} value={form.path} onChange={(e) => setForm({ ...form, path: e.target.value })} /></label>
              <label className="text-sm">Token<input className={input} required type="password" autoComplete="off" value={form.token} onChange={(e) => setForm({ ...form, token: e.target.value })} placeholder="github_pat_…" /></label>
              <div className="col-span-2"><Button type="submit" disabled={busy}>{busy ? 'Connecting…' : 'Connect & sync'}</Button></div>
            </form>
          </>
        )}
        {msg && <p className={`text-sm ${msg.ok ? 'text-emerald-600' : 'text-red-600'}`}>{msg.text}</p>}
      </section>

      {dupes && dupes.remove.length > 0 && (
        <section className="space-y-2 rounded-lg border border-amber-300 bg-amber-50 p-4 dark:border-amber-800 dark:bg-amber-950/40">
          <h2 className="font-semibold">Duplicates</h2>
          <p className="text-sm text-zinc-600 dark:text-zinc-400">
            {dupes.remove.length} flights were imported twice from different files or devices. Merging keeps the most complete
            copy of each, fills in anything it lacks from the other, and removes the extra copy on every synced device.
          </p>
          <Button onClick={async () => { setBusy(true); const n = await mergeDuplicates(); setMsg({ ok: true, text: `Merged ${n} duplicate flights` }); setBusy(false) }} disabled={busy}>
            Merge {dupes.remove.length} duplicates
          </Button>
        </section>
      )}

      <section className="space-y-3">
        <h2 className="font-semibold">Backup</h2>
        <p className="text-sm text-zinc-500">Full local copy in the same format as the synced file. Restoring merges; it never deletes newer data.</p>
        <div className="flex gap-2">
          <Button variant="ghost" onClick={backup}>Download backup</Button>
          <label className="cursor-pointer rounded-md border border-zinc-300 px-3 py-1.5 text-sm font-medium hover:bg-zinc-100 dark:border-zinc-700 dark:hover:bg-zinc-800">
            Restore from file<input type="file" accept=".json,application/json" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; if (f) restore(f); e.target.value = '' }} />
          </label>
        </div>
      </section>
    </div>
  )
}
