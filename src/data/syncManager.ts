import { db, onLocalChange } from './db'
import { githubRemote, githubRepo, type GitHubConfig } from './github'
import { listInbox } from './inbox'
import { syncOnce } from './sync'

export interface SyncStatus {
  state: 'off' | 'idle' | 'syncing' | 'error'
  repo: string | null
  lastSyncAt: string | null
  message: string | null
  /** CSVs waiting in the data repo's inbox/ (null = unknown). */
  inboxCount: number | null
}

const CFG_KEY = 'flightlog.sync.config'
const LAST_KEY = 'flightlog.sync.last'

export function loadConfig(): GitHubConfig | null {
  try { return JSON.parse(localStorage.getItem(CFG_KEY) ?? 'null') } catch { return null }
}

class SyncManager {
  private status: SyncStatus
  private listeners = new Set<() => void>()
  private timer: ReturnType<typeof setTimeout> | null = null
  private running: Promise<void> | null = null
  private again = false
  private started = false

  constructor() {
    const cfg = loadConfig()
    this.status = { state: cfg ? 'idle' : 'off', repo: cfg ? `${cfg.owner}/${cfg.repo}` : null, lastSyncAt: localStorage.getItem(LAST_KEY), message: null, inboxCount: null }
  }

  subscribe = (l: () => void) => { this.listeners.add(l); return () => { this.listeners.delete(l) } }
  getStatus = () => this.status
  private set(p: Partial<SyncStatus>) { this.status = { ...this.status, ...p }; this.listeners.forEach((l) => l()) }

  /** Wire up triggers: local edits (debounced), tab becoming visible, and app start. */
  start() {
    if (this.started) return
    this.started = true
    onLocalChange(() => this.schedule(1500))
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') this.schedule(0) })
    window.addEventListener('online', () => this.schedule(0))
    this.schedule(0)
  }

  schedule(delay: number) {
    if (!loadConfig()) return
    if (this.timer) clearTimeout(this.timer)
    this.timer = setTimeout(() => { this.timer = null; void this.syncNow() }, delay)
  }

  async syncNow(): Promise<void> {
    const cfg = loadConfig()
    if (!cfg) return
    if (this.running) { this.again = true; return this.running }
    this.running = (async () => {
      this.set({ state: 'syncing', message: null })
      try {
        const r = await syncOnce(db, githubRemote(cfg))
        const now = new Date().toISOString()
        localStorage.setItem(LAST_KEY, now)
        this.set({ state: 'idle', lastSyncAt: now, message: r.pushed ? `Uploaded ${r.flights} flights` : `Up to date (${r.flights} flights)` })
        await this.refreshInbox()
      } catch (e) {
        this.set({ state: 'error', message: e instanceof Error ? e.message : String(e) })
      } finally {
        this.running = null
        if (this.again) { this.again = false; this.schedule(0) }
      }
    })()
    return this.running
  }

  /** Client for the data repo, or null when sync isn't configured. */
  repo() { const cfg = loadConfig(); return cfg ? githubRepo(cfg) : null }

  async refreshInbox(): Promise<number | null> {
    const repo = this.repo()
    if (!repo) return null
    try {
      const n = (await listInbox(repo)).length
      this.set({ inboxCount: n })
      return n
    } catch { return null } // inbox is best-effort; sync status already reports access problems
  }

  async connect(cfg: GitHubConfig): Promise<string> {
    const desc = await githubRemote(cfg).check()
    localStorage.setItem(CFG_KEY, JSON.stringify(cfg))
    this.set({ state: 'idle', repo: `${cfg.owner}/${cfg.repo}`, message: null })
    await this.syncNow()
    return desc
  }

  disconnect() {
    localStorage.removeItem(CFG_KEY)
    localStorage.removeItem(LAST_KEY)
    this.set({ state: 'off', repo: null, lastSyncAt: null, message: null, inboxCount: null })
  }
}

export const sync = new SyncManager()
