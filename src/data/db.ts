import Dexie, { type Table } from 'dexie'
import type { Airline, Airport, Flight } from '../domain/types'
import { mergeSnapshots, type ImportBatch, type Snapshot, type Tombstone } from '../domain/snapshot'

export type { ImportBatch }

export class FlightDb extends Dexie {
  flights!: Table<Flight, string>
  batches!: Table<ImportBatch, string>
  tombstones!: Table<Tombstone, string>
  customAirlines!: Table<Airline, string>
  customAirports!: Table<Airport, string>
  constructor(name = 'flightlog') {
    super(name)
    this.version(1).stores({
      flights: 'id, departureDateLocal, importBatchId, originId, destinationId, airlineId',
      batches: 'id, createdAt',
      customAirlines: 'id',
      customAirports: 'icao',
    })
    this.version(2).stores({ tombstones: 'id' })
  }

  private get all() { return [this.flights, this.batches, this.tombstones, this.customAirlines, this.customAirports] }

  async snapshot(): Promise<Snapshot> {
    return this.transaction('r', this.all, async () => ({
      flights: await this.flights.toArray(),
      batches: await this.batches.toArray(),
      tombstones: await this.tombstones.toArray(),
      customAirlines: await this.customAirlines.toArray(),
      customAirports: await this.customAirports.toArray(),
    }))
  }

  /** Atomically merge `incoming` into local data; returns the merged result. */
  async mergeIn(incoming: Snapshot): Promise<Snapshot> {
    return this.transaction('rw', this.all, async () => {
      const merged = mergeSnapshots(await this.snapshot(), incoming)
      const keep = new Set(merged.flights.map((f) => f.id))
      await this.flights.bulkDelete((await this.flights.toCollection().primaryKeys()).filter((id) => !keep.has(id)))
      const keepB = new Set(merged.batches.map((b) => b.id))
      await this.batches.bulkDelete((await this.batches.toCollection().primaryKeys()).filter((id) => !keepB.has(id)))
      await this.flights.bulkPut(merged.flights)
      await this.batches.bulkPut(merged.batches)
      await this.tombstones.bulkPut(merged.tombstones)
      await this.customAirlines.bulkPut(merged.customAirlines)
      await this.customAirports.bulkPut(merged.customAirports)
      return merged
    })
  }
}

export const db = new FlightDb()

type Listener = () => void
const listeners = new Set<Listener>()
/** Fires after user-made changes (not sync writes), so sync can push them. */
export const onLocalChange = (l: Listener) => { listeners.add(l); return () => listeners.delete(l) }
const changed = () => listeners.forEach((l) => l())

export async function applyImport(batch: ImportBatch, add: Flight[], update: Flight[], newAirlines: Airline[], target: FlightDb = db) {
  await target.transaction('rw', [target.flights, target.batches, target.customAirlines], async () => {
    const before = await target.flights.bulkGet(update.map((f) => f.id))
    const replaced = update.flatMap((f, i) => (before[i] ? [{ before: before[i]!, afterUpdatedAt: f.updatedAt }] : []))
    await target.batches.put({ ...batch, replaced })
    await target.flights.bulkPut([...add, ...update])
    await target.customAirlines.bulkPut(newAirlines)
  })
  changed()
}

/**
 * Undo = delete every flight the batch created, and put back flights it overwrote
 * (unless they were edited again afterwards; those later edits win).
 */
export async function undoImport(batchId: string, target: FlightDb = db, deletedAt = new Date().toISOString()) {
  await target.transaction('rw', [target.flights, target.batches, target.tombstones], async () => {
    const ids = (await target.flights.where('importBatchId').equals(batchId).primaryKeys()) as string[]
    const batch = await target.batches.get(batchId)
    for (const r of batch?.replaced ?? []) {
      const now = await target.flights.get(r.before.id)
      if (now && now.updatedAt === r.afterUpdatedAt) await target.flights.put({ ...r.before, updatedAt: deletedAt })
    }
    await target.tombstones.bulkPut([...ids, batchId].map((id) => ({ id, deletedAt })))
    await target.flights.bulkDelete(ids)
    await target.batches.delete(batchId)
  })
  changed()
}

/** Fold duplicates together: tombstone the extras (so other devices drop them too), update the keepers. */
export async function applyDedupe(plan: { keep: Flight[]; remove: string[] }, target: FlightDb = db, deletedAt = new Date().toISOString()) {
  if (!plan.remove.length) return
  await target.transaction('rw', [target.flights, target.tombstones], async () => {
    await target.tombstones.bulkPut(plan.remove.map((id) => ({ id, deletedAt })))
    await target.flights.bulkDelete(plan.remove)
    await target.flights.bulkPut(plan.keep.map((f) => ({ ...f, updatedAt: deletedAt })))
  })
  changed()
}

/** Create or update a single flight (manual entry / edit). */
export async function saveFlight(f: Flight) {
  await db.flights.put(f)
  changed()
}

export async function deleteFlight(id: string) {
  await db.transaction('rw', [db.flights, db.tombstones], async () => {
    await db.tombstones.put({ id, deletedAt: new Date().toISOString() })
    await db.flights.delete(id)
  })
  changed()
}
