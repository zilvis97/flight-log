import { emptySnapshot, parseSnapshot, serializeSnapshot, type Snapshot } from '../domain/snapshot'

/** Remote write rejected because the file changed since it was read (optimistic concurrency). */
export class ConflictError extends Error {}

export interface RemoteFile { text: string | null; sha: string | null }
export interface Remote {
  get(): Promise<RemoteFile>
  put(text: string, sha: string | null, message: string): Promise<void>
}
export interface LocalStore { mergeIn(s: Snapshot): Promise<Snapshot> }

export interface SyncResult { pushed: boolean; flights: number }

/** Pull → merge into local → push if the merged result differs from remote. Retries on concurrent remote writes. */
export async function syncOnce(local: LocalStore, remote: Remote, retries = 3): Promise<SyncResult> {
  for (let attempt = 0; ; attempt++) {
    const r = await remote.get()
    const remoteSnap = r.text ? parseSnapshot(r.text) : emptySnapshot()
    const merged = await local.mergeIn(remoteSnap)
    const text = serializeSnapshot(merged)
    if (r.text != null && text === serializeSnapshot(remoteSnap)) return { pushed: false, flights: merged.flights.length }
    try {
      await remote.put(text, r.sha, `Update flight log (${merged.flights.length} flights)`)
      return { pushed: true, flights: merged.flights.length }
    } catch (e) {
      if (!(e instanceof ConflictError) || attempt >= retries) throw e
    }
  }
}
