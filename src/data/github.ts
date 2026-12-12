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

/** Reads/writes one JSON file in a (private) repo via the contents API, using a fine-grained token. */
export function githubRemote(cfg: GitHubConfig, fetchFn: typeof fetch = (...a) => fetch(...a)): Remote & { check(): Promise<string> } {
  const repoUrl = `${API}/repos/${encodeURIComponent(cfg.owner)}/${encodeURIComponent(cfg.repo)}`
  const fileUrl = `${repoUrl}/contents/${cfg.path.split('/').map(encodeURIComponent).join('/')}`
  const call = async (url: string, init: RequestInit = {}) => {
    const res = await fetchFn(url, {
      ...init,
      cache: 'no-store',
      headers: { Accept: 'application/vnd.github+json', Authorization: `Bearer ${cfg.token}`, 'X-GitHub-Api-Version': '2022-11-28', ...(init.headers ?? {}) },
    })
    return res
  }
  const fail = async (res: Response, what: string): Promise<never> => {
    const body = await res.json().catch(() => ({}))
    const hint = res.status === 401 ? ' (token invalid or expired)' : res.status === 403 ? ' (token lacks Contents read/write on this repo, or rate limited)' : res.status === 404 ? ' (repo not found, or token has no access to it)' : ''
    throw new GitHubError(res.status, `${what}: ${res.status} ${body.message ?? res.statusText}${hint}`)
  }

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
    async get() {
      const res = await call(fileUrl)
      if (res.status === 404) {
        const repo = await call(repoUrl)
        if (!repo.ok) await fail(repo, 'Repository')
        return { text: null, sha: null }
      }
      if (!res.ok) await fail(res, 'Download')
      const j = await res.json()
      let b64: string = j.content ?? ''
      if (!b64 && j.size > 0) { // > 1 MB: contents API omits content; fetch the blob instead
        const blob = await call(`${repoUrl}/git/blobs/${j.sha}`)
        if (!blob.ok) await fail(blob, 'Download blob')
        b64 = (await blob.json()).content
      }
      return { text: fromBase64(b64), sha: j.sha }
    },
    async put(text, sha, message) {
      const res = await call(fileUrl, { method: 'PUT', body: JSON.stringify({ message, content: toBase64(text), ...(sha ? { sha } : {}) }) })
      if (res.status === 409 || (res.status === 422 && !sha)) throw new ConflictError('remote file changed')
      if (!res.ok) await fail(res, 'Upload')
    },
  }
}
