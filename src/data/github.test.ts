import { describe, expect, it } from 'vitest'
import { fromBase64, githubRemote, githubRepo, toBase64 } from './github'
import { archiveInboxFile, listInbox, readInboxFile } from './inbox'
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
    const path = decodeURIComponent(url.split('/contents/')[1])
    const f = files.get(path)
    if (method === 'GET' && !f) {
      const kids = [...files.keys()].filter((k) => k.startsWith(path + '/'))
      if (!kids.length) return json(404, { message: 'Not Found' })
      const names = [...new Set(kids.map((k) => k.slice(path.length + 1).split('/')[0]))]
      return json(200, names.map((n) => ({ name: n, path: `${path}/${n}`, sha: files.get(`${path}/${n}`)?.sha ?? 'tree', type: files.has(`${path}/${n}`) ? 'file' : 'dir' })))
    }
    if (method === 'GET') return json(200, { sha: f!.sha, size: f!.content.length, content: f!.content.replace(/(.{60})/g, '$1\n') })
    const body = JSON.parse(init.body as string)
    if (method === 'DELETE') { if (!f || f.sha !== body.sha) return json(409, {}); files.delete(path); return json(200, {}) }
    if (f ? body.sha !== f.sha : body.sha) return json(409, { message: 'does not match' })
    files.set(path, { content: body.content, sha: `s${++n}` })
    return json(200, { content: { sha: `s${n}` } })
  }) as typeof fetch
  return { fetchFn, calls, files }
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

describe('inbox', () => {
  it('lists CSVs, reads them, and archives them to inbox/processed', async () => {
    const api = fakeApi()
    const repo = githubRepo({ owner: 'me', repo: 'data', token: 'tok' }, api.fetchFn)
    expect(await listInbox(repo)).toEqual([]) // no inbox folder yet
    await repo.write('inbox/README.md', '# how to', null, 'm')
    await repo.write('inbox/2027-01-flights.csv', 'Date,From,To\n', null, 'm')
    await repo.write('inbox/processed/old.csv', 'x', null, 'm')
    const files = await listInbox(repo)
    expect(files.map((f) => f.name)).toEqual(['2027-01-flights.csv'])
    const text = await readInboxFile(repo, files[0])
    expect(text).toBe('Date,From,To\n')
    await archiveInboxFile(repo, files[0], text, '2 added')
    expect(await listInbox(repo)).toEqual([])
    expect([...api.files.keys()].some((k) => /^inbox\/processed\/\d{4}-\d{2}-\d{2}-2027-01-flights\.csv$/.test(k))).toBe(true)
  })
})
