import { ConflictError, type Remote } from './sync'

export interface GitHubConfig { owner: string; repo: string; path: string; token: string }

const API = 'https://api.github.com'

export function toBase64(text: string): string {
  const bytes = new TextEncoder().encode(text)
  let bin = ''
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(bin)
}
export function fromBase64(b64: string): string {
  const bin = atob(b64.replace(/\s/g, ''))
  return new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0)))
}

export class GitHubError extends Error {
  constructor(public status: number, message: string) { super(message) }
}

export interface RepoEntry { name: string; path: string; sha: string; type: 'file' | 'dir' | string }

/** Minimal GitHub contents-API client for one (private) repo, using a fine-grained token. */
export function githubRepo(cfg: Pick<GitHubConfig, 'owner' | 'repo' | 'token'>, fetchFn: typeof fetch = (...a) => fetch(...a)) {
  const repoUrl = `${API}/repos/${encodeURIComponent(cfg.owner)}/${encodeURIComponent(cfg.repo)}`
  const url = (path: string) => `${repoUrl}/contents/${path.split('/').map(encodeURIComponent).join('/')}`
  const call = (u: string, init: RequestInit = {}) =>
    fetchFn(u, { ...init, cache: 'no-store', headers: { Accept: 'application/vnd.github+json', Authorization: `Bearer ${cfg.token}`, 'X-GitHub-Api-Version': '2022-11-28', ...(init.headers ?? {}) } })
  const fail = async (res: Response, what: string): Promise<never> => {
    const body = await res.json().catch(() => ({}))
    const hint = res.status === 401 ? ' (token invalid or expired)' : res.status === 403 ? ' (token lacks Contents read/write on this repo, or rate limited)' : res.status === 404 ? ' (repo not found, or token has no access to it)' : ''
    throw new GitHubError(res.status, `${what}: ${res.status} ${body.message ?? res.statusText}${hint}`)
  }
  const assertRepo = async () => { const r = await call(repoUrl); if (!r.ok) await fail(r, 'Repository') }

  return {
    /** Verifies repo access; returns a human-readable description. */
    async check() {
      const res = await call(repoUrl)
      if (!res.ok) await fail(res, 'Repository check')
      const j = await res.json()
      if (!j.private) throw new GitHubError(0, `${j.full_name} is public — use a private repo for your flight data`)
      if (j.permissions && !j.permissions.push) throw new GitHubError(403, `Token can read ${j.full_name} but not write to it`)
      return `${j.full_name} (private)`
    },
    /** File text + sha, or nulls if the file does not exist. */
    async read(path: string): Promise<{ text: string | null; sha: string | null }> {
      const res = await call(url(path))
      if (res.status === 404) { await assertRepo(); return { text: null, sha: null } }
      if (!res.ok) await fail(res, `Download ${path}`)
      const j = await res.json()
      let b64: string = j.content ?? ''
      if (!b64 && j.size > 0) { // > 1 MB: contents API omits content; fetch the blob instead
        const blob = await call(`${repoUrl}/git/blobs/${j.sha}`)
        if (!blob.ok) await fail(blob, 'Download blob')
        b64 = (await blob.json()).content
      }
      return { text: fromBase64(b64), sha: j.sha }
    },
    /** Create (sha null) or update (sha = current) a file. Throws ConflictError if it changed meanwhile. */
    async write(path: string, text: string, sha: string | null, message: string) {
      const res = await call(url(path), { method: 'PUT', body: JSON.stringify({ message, content: toBase64(text), ...(sha ? { sha } : {}) }) })
      if (res.status === 409 || (res.status === 422 && !sha)) throw new ConflictError(`${path} changed on GitHub`)
      if (!res.ok) await fail(res, `Upload ${path}`)
    },
    async remove(path: string, sha: string, message: string) {
      const res = await call(url(path), { method: 'DELETE', body: JSON.stringify({ message, sha }) })
      if (res.status === 409) throw new ConflictError(`${path} changed on GitHub`)
      if (!res.ok && res.status !== 404) await fail(res, `Delete ${path}`)
    },
    /** Directory entries; empty if the directory does not exist. */
    async list(path: string): Promise<RepoEntry[]> {
      const res = await call(url(path))
      if (res.status === 404) { await assertRepo(); return [] }
      if (!res.ok) await fail(res, `List ${path}`)
      const j = await res.json()
      return Array.isArray(j) ? j.map((e: RepoEntry) => ({ name: e.name, path: e.path, sha: e.sha, type: e.type })) : []
    },
  }
}
export type GitHubRepo = ReturnType<typeof githubRepo>

/** The synced data file as a sync Remote. */
export function githubRemote(cfg: GitHubConfig, fetchFn?: typeof fetch): Remote & { check(): Promise<string> } {
  const repo = githubRepo(cfg, fetchFn)
  return { check: repo.check, get: () => repo.read(cfg.path), put: (text, sha, message) => repo.write(cfg.path, text, sha, message) }
}
