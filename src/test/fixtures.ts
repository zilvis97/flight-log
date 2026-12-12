import fs from 'node:fs'
import path from 'node:path'
import { RefData } from '../domain/refdata'
import { FR24_COLUMNS, parseFr24Csv } from '../domain/fr24'
import { commitPlan, planImport } from '../domain/importPlan'
import type { Flight } from '../domain/types'

const root = path.resolve(__dirname, '../..')
const json = (p: string) => JSON.parse(fs.readFileSync(path.join(root, p), 'utf8'))
const AP = json('public/refdata/airports.json')
const AL = json('public/refdata/airlines.json')

/** Fresh RefData per test (importer may register custom airlines). */
export const loadRef = () => RefData.fromJson(AP, AL)
const seedPath = (name: 'export' | 'deduped') => path.join(root, 'seed', name === 'export' ? 'flightdiary_2026_12_12_05_20.csv' : 'flightradar24-import-deduped.csv')
export const seed = (name: 'export' | 'deduped') => fs.readFileSync(seedPath(name), 'utf8')
/** Seed CSVs are personal data kept out of git; tests using them are skipped where absent (e.g. CI). */
export const hasSeed = fs.existsSync(seedPath('export')) && fs.existsSync(seedPath('deduped'))

/** Build an FR24 CSV from partial rows. */
export function csv(rows: Partial<Record<(typeof FR24_COLUMNS)[number], string>>[]): string {
  const esc = (v: string) => (/[",]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v)
  return [FR24_COLUMNS.join(','), ...rows.map((r) => FR24_COLUMNS.map((c) => esc(r[c] ?? (/(Seat type|Flight class|Flight reason)/.test(c) ? '0' : ''))).join(','))].join('\n')
}

/** Simulated store: run parse → plan → commit (default actions) and return the resulting flights. */
export function importInto(db: Flight[], text: string, ref: RefData, batch = 'b') {
  let n = 0
  const rows = planImport(parseFr24Csv(text, ref), db, ref)
  const c = commitPlan(rows, ref, batch, () => `${batch}-${++n}`)
  const updated = new Map(c.update.map((f) => [f.id, f]))
  return { rows, commit: c, db: [...db.map((f) => updated.get(f.id) ?? f), ...c.add] }
}
