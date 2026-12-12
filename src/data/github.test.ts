import { describe, expect, it } from 'vitest'
import { fromBase64, githubRemote, toBase64 } from './github'
import { ConflictError } from './sync'

/** Minimal fake of the GitHub contents API. */
function fakeApi() {
  const files = new Map<string, { content: string; sha: string }>()
  let n = 0
  const calls: { method: string; url: string; auth: string }[] = []
  const fetchFn = (async (url: string, init: RequestInit = {}) => {
    const method = init.method ?? 'GET'
    calls.push({ method, url, auth: (init.headers as Record<string, string>).Authorization })
    const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status })
    if (url.endsWith('/repos/me/data')) return json(200, { full_name: 'me/data', private: true, permissions: { push: true } })
    const path = url.split('/contents/')[1]
    const f = files.get(path)
    if (method === 'GET') return f ? json(200, { sha: f.sha, size: f.content.length, content: f.content.replace(/(.{60})/g, '$1\n') }) : json(404, { message: 'Not Found' })
    const body = JSON.parse(init.body as string)
    if (f ? body.sha !== f.sha : body.sha) return json(409, { message: 'does not match' })
    files.set(path, { content: body.content, sha: `s${++n}` })
    return json(200, { content: { sha: `s${n}` } })
  }) as typeof fetch
  return { fetchFn, calls }
}

describe('githubRemote', () => {
  it('creates, reads and updates the data file with optimistic concurrency', async () => {
    const api = fakeApi()
    const r = githubRemote({ owner: 'me', repo: 'data', path: 'data/flights.json', token: 'tok' }, api.fetchFn)
    expect(await r.check()).toBe('me/data (private)')
    expect(await r.get()).toEqual({ text: null, sha: null })
    const text = '{"note":"Vilnius ✈ Šiauliai"}\n'.repeat(50)
    await r.put(text, null, 'init')
    const got = await r.get()
    expect(got.text).toBe(text) // UTF-8 + line-wrapped base64 survive
    await expect(r.put('x', 'stale', 'm')).rejects.toBeInstanceOf(ConflictError)
    await r.put('y', got.sha, 'm')
    expect((await r.get()).text).toBe('y')
    expect(api.calls.every((c) => c.auth === 'Bearer tok' && c.url.startsWith('https://api.github.com/repos/me/data'))).toBe(true)
    expect(api.calls.some((c) => c.url.includes('/contents/data/flights.json'))).toBe(true)
    expect(fromBase64(toBase64('ąčęėįšųūž'))).toBe('ąčęėįšųūž')
  })
})
