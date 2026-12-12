import { createContext, useContext, useEffect, useState, type ReactNode } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { RefData } from '../domain/refdata'
import { db } from './db'

const Ctx = createContext<RefData | null>(null)

async function loadRef(): Promise<RefData> {
  const base = import.meta.env.BASE_URL
  const [ap, al] = await Promise.all([fetch(`${base}refdata/airports.json`).then((r) => r.json()), fetch(`${base}refdata/airlines.json`).then((r) => r.json())])
  const ref = RefData.fromJson(ap, al)
  for (const a of await db.customAirports.toArray()) ref.addAirport(a)
  for (const a of await db.customAirlines.toArray()) ref.addAirline(a)
  return ref
}

export function RefProvider({ children }: { children: ReactNode }) {
  const [ref, setRef] = useState<RefData | null>(null)
  const [err, setErr] = useState<string | null>(null)
  useEffect(() => { loadRef().then(setRef, (e) => setErr(String(e))) }, [])
  // Custom airlines/airports can arrive later via sync from another device.
  const custom = useLiveQuery(() => Promise.all([db.customAirlines.toArray(), db.customAirports.toArray()]), [])
  useEffect(() => { if (ref && custom) { custom[1].forEach((a) => ref.addAirport(a)); custom[0].forEach((a) => ref.addAirline(a)) } }, [ref, custom])
  if (err) return <p className="p-6 text-red-600">Failed to load reference data: {err}</p>
  if (!ref) return <p className="p-6 text-zinc-500">Loading airports…</p>
  return <Ctx.Provider value={ref}>{children}</Ctx.Provider>
}

export function useRefData(): RefData {
  const r = useContext(Ctx)
  if (!r) throw new Error('RefProvider missing')
  return r
}
