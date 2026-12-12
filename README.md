# Flight Log

Personal flight logbook. Static site (Vite + React + TS) on GitHub Pages; no server. Data lives in the browser (IndexedDB) and syncs to `flights.json` in a **private** GitHub repo (Settings → GitHub sync, fine-grained token with Contents read/write on that repo only).

Deviations from the original spec (kept locally in `seed/`, not committed): no Next.js/Prisma/server; Dexie/IndexedDB instead of SQLite.

```bash
npm install
npm run dev        # http://localhost:5173
npm test           # parser, dedupe, timezone tests (+ private seed tests if present locally)
npm run refdata    # rebuild public/refdata from upstream + refdata/*.json overrides
```

## Deploy
Push to `main` → `.github/workflows/deploy.yml` tests, builds, deploys to Pages (repo Settings → Pages → Source: GitHub Actions).
`seed/` (personal history, spec) and `*.private.test.ts` (tests that name real flights) are git-ignored; this repo is public.

## Sync
Pull → merge → push of one JSON file (one record per line for readable git diffs). Merge is last-writer-wins per flight by `updatedAt`; deletions travel as tombstones. Concurrent writes are detected via the file `sha` and retried. Triggers: app start, 1.5s after local changes, tab focus, manual.

## Layout
- `src/domain/` — pure logic: `fr24.ts` (CSV parse), `importPlan.ts` (dedupe/classify/commit), `time.ts` (tz derivation), `sequence.ts` (impossible-sequence check), `refdata.ts` (airport/airline resolution).
- `src/domain/snapshot.ts` — data file format + merge.
- `src/data/` — IndexedDB (Dexie), `sync.ts` (engine), `github.ts` (contents API), `syncManager.ts` (triggers/status).
- `refdata/` — curated, reviewable corrections: airline overrides (Peach `MM`, Scoot `TR/TGW`…), airport code aliases (`REP`→`SAI`).
- `public/refdata/` — generated. Airports: [mwgg/Airports](https://github.com/mwgg/Airports) (MIT). Airlines: [OpenFlights](https://openflights.org/data) (ODbL).
