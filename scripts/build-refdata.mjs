// Builds public/refdata/{airports,airlines}.json from cached upstream sources + curated overrides.
// Upstream: mwgg/Airports (MIT, maintained, IANA tz) and OpenFlights airlines.dat (ODbL).
// Run: npm run refdata   (downloads into scripts/.cache if missing)
import fs from 'node:fs'
import path from 'node:path'

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..')
const cache = path.join(root, 'scripts/.cache')
const out = path.join(root, 'public/refdata')
fs.mkdirSync(cache, { recursive: true })
fs.mkdirSync(out, { recursive: true })

async function cached(name, url) {
  const p = path.join(cache, name)
  if (!fs.existsSync(p)) {
    const res = await fetch(url)
    if (!res.ok) throw new Error(`${url}: ${res.status}`)
    fs.writeFileSync(p, Buffer.from(await res.arrayBuffer()))
  }
  return fs.readFileSync(p, 'utf8')
}

// ---- airports ----
const mwgg = JSON.parse(await cached('airports-mwgg.json', 'https://raw.githubusercontent.com/mwgg/Airports/master/airports.json'))
const airportFixes = JSON.parse(fs.readFileSync(path.join(root, 'refdata/airport-overrides.json'), 'utf8')).airports
const airports = []
let rejected = 0
for (const raw of Object.values(mwgg)) {
  const a = { ...raw, ...(airportFixes[raw.icao] ?? {}) }
  if (!a.tz || !a.icao) { rejected++; continue } // spec: every airport must have an IANA tz
  const round = (n) => Math.round(n * 1e5) / 1e5
  // compact tuple: [icao, iata|null, name, city, countryIso2, lat, lon, tz]
  airports.push([a.icao, a.iata || null, a.name, a.city || '', a.country || '', round(a.lat), round(a.lon), a.tz])
}
airports.sort((x, y) => x[0].localeCompare(y[0]))
const aliases = JSON.parse(fs.readFileSync(path.join(root, 'refdata/airport-aliases.json'), 'utf8')).aliases
fs.writeFileSync(path.join(out, 'airports.json'), JSON.stringify({ v: 1, fields: ['icao', 'iata', 'name', 'city', 'country', 'lat', 'lon', 'tz'], rows: airports, aliases }))

// ---- airlines ----
function parseDat(line) {
  const cells = []
  let cur = '', q = false
  for (const ch of line) {
    if (ch === '"') q = !q
    else if (ch === ',' && !q) { cells.push(cur); cur = '' }
    else cur += ch
  }
  cells.push(cur)
  return cells.map((c) => (c === '\\N' || c === '' || c === '-' ? null : c.trim()))
}
const dat = await cached('airlines.dat', 'https://raw.githubusercontent.com/jpatokal/openflights/master/data/airlines.dat')
const byIcao = new Map()
const extra = []
for (const line of dat.split('\n')) {
  if (!line.trim()) continue
  const [, name, , iata, icao, , country, active] = parseDat(line)
  if (!name || active !== 'Y') continue
  const okIata = iata && /^[A-Z0-9]{2}$/.test(iata) ? iata : null
  const okIcao = icao && /^[A-Z]{3}$/.test(icao) ? icao : null
  if (!okIata && !okIcao) continue
  const rec = { icao: okIcao, iata: okIata, name, country: country || '', activeFrom: null, activeTo: null, verified: false }
  if (okIcao) byIcao.set(okIcao, rec)
  else extra.push(rec)
}
const overrides = JSON.parse(fs.readFileSync(path.join(root, 'refdata/airline-overrides.json'), 'utf8')).airlines
for (const o of overrides) {
  const rec = { icao: o.icao, iata: o.iata, name: o.name, country: o.country, activeFrom: o.activeFrom ?? null, activeTo: o.activeTo ?? null, verified: true }
  if (o.icao) byIcao.set(o.icao, rec)
  else extra.push(rec)
}
const airlines = [...byIcao.values(), ...extra].map((a) => [a.icao, a.iata, a.name, a.country, a.activeFrom, a.activeTo, a.verified ? 1 : 0])
fs.writeFileSync(path.join(out, 'airlines.json'), JSON.stringify({ v: 1, fields: ['icao', 'iata', 'name', 'country', 'activeFrom', 'activeTo', 'verified'], rows: airlines }))

console.log(`airports: ${airports.length} (rejected ${rejected} without tz/icao), aliases: ${aliases.length}, airlines: ${airlines.length}`)
