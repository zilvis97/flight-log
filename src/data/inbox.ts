import type { GitHubRepo } from './github'

/** Folder in the data repo where an email agent (e.g. Muse) drops FR24-format CSVs. */
export const INBOX_DIR = 'inbox'
export const PROCESSED_DIR = 'inbox/processed'

export interface InboxFile { name: string; path: string; sha: string }

export async function listInbox(repo: GitHubRepo): Promise<InboxFile[]> {
  return (await repo.list(INBOX_DIR))
    .filter((e) => e.type === 'file' && /\.csv$/i.test(e.name))
    .map(({ name, path, sha }) => ({ name, path, sha }))
    .sort((a, b) => a.name.localeCompare(b.name))
}

export async function readInboxFile(repo: GitHubRepo, f: InboxFile): Promise<string> {
  const r = await repo.read(f.path)
  if (r.text == null) throw new Error(`${f.path} is gone (already processed on another device?)`)
  return r.text
}

/** Move a reviewed file to inbox/processed/ (a copy is kept so nothing an agent wrote is ever lost). */
export async function archiveInboxFile(repo: GitHubRepo, f: InboxFile, text: string, outcome: string) {
  const stamp = new Date().toISOString().slice(0, 10)
  const target = `${PROCESSED_DIR}/${stamp}-${f.name}`
  const existing = await repo.read(target)
  await repo.write(target, text, existing.sha, `Inbox: processed ${f.name} (${outcome})`)
  await repo.remove(f.path, f.sha, `Inbox: remove processed ${f.name}`)
}
