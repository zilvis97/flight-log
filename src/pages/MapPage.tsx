import { useEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { useLiveQuery } from 'dexie-react-hooks'
import { LngLatBounds, Map as MlMap, NavigationControl, Popup, setWorkerUrl, type GeoJSONSource } from 'maplibre-gl'
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?url'
import type * as GeoJSON from 'geojson'
import 'maplibre-gl/dist/maplibre-gl.css'
import { db } from '../data/db'
import { useRefData } from '../data/refContext'
import { greatCircle, summarizeRoutes, type RouteSummary } from '../domain/geo'
import type { RefData } from '../domain/refdata'
import { code, country } from '../format'
import { computeStats } from '../domain/stats'
import { StatsPanels } from '../components/StatsPanels'

// MapLibre resolves its worker relative to its own module, which breaks once Vite bundles it.
setWorkerUrl(workerUrl)

// Natural-colour OSM basemap (OpenFreeMap "liberty": free, no API key).
const STYLE = 'https://tiles.openfreemap.org/styles/liberty'
// Warm arcs read on both green land and blue water: orange → deep red by frequency; violet dashes for upcoming.
const THEME = { low: '#f26b1d', high: '#a3150b', upcoming: '#6a4ce2', dot: '#191919', ring: '#ffffff' }

const ON = 'border-zinc-900 bg-zinc-900 text-white dark:border-zinc-100 dark:bg-zinc-100 dark:text-zinc-900'
const OFF = 'border-zinc-300 text-zinc-700 hover:bg-zinc-100 dark:border-zinc-700 dark:text-zinc-300 dark:hover:bg-zinc-800'
const fmt = new Intl.NumberFormat('en')
const yearsLabel = (ys: string[]) => (ys.length === 1 ? ys[0] : `${ys[0]}–${ys[ys.length - 1]}`)

function toGeoJson(s: RouteSummary, ref: RefData) {
  const routes: GeoJSON.FeatureCollection = {
    type: 'FeatureCollection',
    features: s.routes.map((r) => {
      const a = ref.airport(r.a)!, b = ref.airport(r.b)!
      return {
        type: 'Feature',
        properties: { key: r.key, flights: r.flights, upcoming: r.upcoming, label: `${code(ref, r.a)} ⇄ ${code(ref, r.b)}`, km: r.km, years: yearsLabel(r.years) },
        geometry: { type: 'LineString', coordinates: greatCircle(a, b) },
      }
    }),
  }
  const airports: GeoJSON.FeatureCollection = {
    type: 'FeatureCollection',
    features: s.airports.map((v) => {
      const a = ref.airport(v.icao)!
      return { type: 'Feature', properties: { icao: a.icao, code: a.iata ?? a.icao, name: a.name, city: a.city, country: country(a.country), visits: v.visits }, geometry: { type: 'Point', coordinates: [a.lon, a.lat] } }
    }),
  }
  return { routes, airports }
}

function addLayers(map: MlMap, data: ReturnType<typeof toGeoJson>, maxFlights: number) {
  const t = THEME
  map.addSource('routes', { type: 'geojson', data: data.routes })
  map.addSource('airports', { type: 'geojson', data: data.airports })
  const m = Math.max(2, maxFlights)
  map.addLayer({
    id: 'routes-upcoming', type: 'line', source: 'routes', filter: ['==', ['get', 'flights'], 0],
    paint: { 'line-color': t.upcoming, 'line-width': 1.5, 'line-dasharray': [2, 2], 'line-opacity': 0.9 },
    layout: { 'line-cap': 'round' },
  })
  map.addLayer({
    id: 'routes', type: 'line', source: 'routes', filter: ['>', ['get', 'flights'], 0],
    paint: {
      'line-color': ['interpolate', ['linear'], ['get', 'flights'], 1, t.low, m, t.high],
      'line-width': ['interpolate', ['linear'], ['get', 'flights'], 1, 1.5, m, 4.5],
      'line-opacity': ['interpolate', ['linear'], ['get', 'flights'], 1, 0.65, m, 0.95],
    },
    layout: { 'line-cap': 'round', 'line-join': 'round', 'line-sort-key': ['get', 'flights'] },
  })
  // Invisible wide hit-target for hover.
  map.addLayer({ id: 'routes-hit', type: 'line', source: 'routes', paint: { 'line-width': 12, 'line-opacity': 0 } })
  map.addLayer({
    id: 'airports', type: 'circle', source: 'airports',
    paint: {
      'circle-color': t.dot,
      'circle-radius': ['interpolate', ['linear'], ['sqrt', ['get', 'visits']], 0, 3, 8, 8],
      'circle-stroke-color': t.ring, 'circle-stroke-width': 2,
    },
  })
  map.addLayer({
    id: 'airport-labels', type: 'symbol', source: 'airports', minzoom: 2.5,
    layout: { 'text-field': ['get', 'code'], 'text-font': ['Noto Sans Bold'], 'text-size': 11, 'text-offset': [0, 1.1], 'text-anchor': 'top', 'text-optional': true },
    paint: { 'text-color': t.dot, 'text-halo-color': t.ring, 'text-halo-width': 1.5 },
  })
}

function fit(map: MlMap, data: ReturnType<typeof toGeoJson>, animate: boolean) {
  const b = new LngLatBounds()
  for (const f of data.routes.features) for (const c of (f.geometry as GeoJSON.LineString).coordinates) b.extend(c as [number, number])
  for (const f of data.airports.features) b.extend((f.geometry as GeoJSON.Point).coordinates as [number, number])
  if (!b.isEmpty()) map.fitBounds(b, { padding: 40, maxZoom: 6, animate })
}

export function MapPage() {
  const ref = useRefData()
  const flights = useLiveQuery(() => db.flights.toArray(), [])
  const [selYears, setSelYears] = useState<string[]>([]) // empty = all
  const [upcoming, setUpcoming] = useState(true)
  const container = useRef<HTMLDivElement>(null)
  const mapRef = useRef<MlMap | null>(null)

  const yearCounts = useMemo(() => {
    const m = new Map<string, number>()
    for (const f of flights ?? []) if (f.status !== 'cancelled') m.set(f.departureDateLocal.slice(0, 4), (m.get(f.departureDateLocal.slice(0, 4)) ?? 0) + 1)
    return [...m].sort((a, b) => a[0].localeCompare(b[0]))
  }, [flights])
  const toggleYear = (y: string) => setSelYears((s) => (s.includes(y) ? s.filter((x) => x !== y) : [...s, y]))
  const summary = useMemo(() => summarizeRoutes(flights ?? [], ref, { years: selYears, includeUpcoming: upcoming }), [flights, ref, selYears, upcoming])
  const data = useMemo(() => toGeoJson(summary, ref), [summary, ref])
  const stats = useMemo(() => computeStats(flights ?? [], ref, { years: selYears }), [flights, ref, selYears])
  const maxFlights = summary.routes[0]?.flights ?? 1
  const latest = useRef({ data, maxFlights })
  latest.current = { data, maxFlights }

  // Create the map once.
  useEffect(() => {
    if (!container.current) return
    const map = new MlMap({ container: container.current, style: STYLE, center: [60, 25], zoom: 1.3, attributionControl: { compact: true } })
    mapRef.current = map
    map.addControl(new NavigationControl({ showCompass: false }), 'top-right')
    const tip = new Popup({ closeButton: false, closeOnClick: false, offset: 10, className: 'map-tip' })
    map.on('load', () => {
      // Basemap labels default to local + Latin names; show English like Google Maps.
      for (const layer of map.getStyle().layers) {
        if (layer.type !== 'symbol') continue
        const tf = map.getLayoutProperty(layer.id, 'text-field')
        if (tf && JSON.stringify(tf).includes('name')) map.setLayoutProperty(layer.id, 'text-field', ['coalesce', ['get', 'name:en'], ['get', 'name_en'], ['get', 'name:latin'], ['get', 'name']])
      }
      addLayers(map, latest.current.data, latest.current.maxFlights)
      fit(map, latest.current.data, false)
    })
    map.on('mousemove', 'routes-hit', (e) => {
      const p = e.features?.[0]?.properties
      if (!p) return
      map.getCanvas().style.cursor = 'pointer'
      const what = p.flights > 0 ? `${p.flights} flight${p.flights > 1 ? 's' : ''}${p.upcoming ? ` + ${p.upcoming} upcoming` : ''}` : `${p.upcoming} upcoming`
      tip.setLngLat(e.lngLat).setHTML(`<b>${p.label}</b><br>${what} · ${fmt.format(p.km)} km · ${p.years}`).addTo(map)
    })
    map.on('mouseleave', 'routes-hit', () => { map.getCanvas().style.cursor = ''; tip.remove() })
    map.on('mousemove', 'airports', (e) => {
      const p = e.features?.[0]?.properties
      if (!p) return
      map.getCanvas().style.cursor = 'pointer'
      tip.setLngLat(e.lngLat).setHTML(`<b>${p.code}</b> ${p.name}<br>${p.city}, ${p.country} · ${p.visits} visit${p.visits === 1 ? '' : 's'}<br><span style="opacity:.7">Click to list flights</span>`).addTo(map)
    })
    map.on('mouseleave', 'airports', () => { map.getCanvas().style.cursor = ''; tip.remove() })
    map.on('click', 'airports', (e) => {
      const icao = e.features?.[0]?.properties?.icao
      if (icao) window.location.hash = `#/flights?airport=${icao}`
    })
    return () => { tip.remove(); map.remove(); mapRef.current = null }
  }, [])

  // Update data in place when filters change.
  useEffect(() => {
    const map = mapRef.current
    if (!map || !map.isStyleLoaded() || !map.getSource('routes')) return
    ;(map.getSource('routes') as GeoJSONSource).setData(data.routes)
    ;(map.getSource('airports') as GeoJSONSource).setData(data.airports)
    const t = THEME, m = Math.max(2, maxFlights)
    map.setPaintProperty('routes', 'line-color', ['interpolate', ['linear'], ['get', 'flights'], 1, t.low, m, t.high])
    map.setPaintProperty('routes', 'line-width', ['interpolate', ['linear'], ['get', 'flights'], 1, 1.5, m, 4.5])
    map.setPaintProperty('routes', 'line-opacity', ['interpolate', ['linear'], ['get', 'flights'], 1, 0.65, m, 0.95])
    fit(map, data, true)
  }, [data, maxFlights])

  if (flights && !flights.length) return (
    <div className="py-16 text-center text-zinc-500"><p>No flights to map yet.</p><Link to="/import" className="mt-2 inline-block underline">Import a CSV</Link></div>
  )

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <h1 className="mr-2 text-xl font-semibold">Map</h1>
        <div role="group" aria-label="Filter by year" className="flex flex-wrap gap-1.5">
          <button aria-pressed={!selYears.length} onClick={() => setSelYears([])}
            className={`rounded-full border px-2.5 py-0.5 text-sm tabular ${!selYears.length ? ON : OFF}`}>All years</button>
          {yearCounts.map(([y, n]) => (
            <button key={y} aria-pressed={selYears.includes(y)} onClick={() => toggleYear(y)} title={`${n} flights`}
              className={`rounded-full border px-2.5 py-0.5 text-sm tabular ${selYears.includes(y) ? ON : OFF}`}>{y}</button>
          ))}
        </div>
        <label className="ml-auto flex items-center gap-1 text-sm"><input type="checkbox" checked={upcoming} onChange={(e) => setUpcoming(e.target.checked)} />upcoming</label>
      </div>
      {selYears.length > 0 && <p className="-mt-2 text-xs text-zinc-500">Click more years to combine them; click a selected year to remove it.</p>}

      <div className="relative">
        <div ref={container} className="h-[65vh] min-h-80 overflow-hidden rounded-lg border border-zinc-200 dark:border-zinc-800" />
        <div className="pointer-events-none absolute bottom-2 left-2 space-y-1 rounded-md bg-white/85 px-2.5 py-1.5 text-xs text-zinc-700 shadow-sm dark:bg-zinc-900/85 dark:text-zinc-300">
          <div className="flex items-center gap-2">
            <svg width="28" height="8"><line x1="1" y1="4" x2="27" y2="4" stroke={THEME.low} strokeWidth="1.5" strokeLinecap="round" /></svg>1 flight
            <svg width="28" height="8"><line x1="2" y1="4" x2="26" y2="4" stroke={THEME.high} strokeWidth="4.5" strokeLinecap="round" /></svg>{Math.max(2, maxFlights)}+ flights
          </div>
          {upcoming && <div className="flex items-center gap-2"><svg width="28" height="8"><line x1="1" y1="4" x2="27" y2="4" stroke={THEME.upcoming} strokeWidth="1.5" strokeDasharray="3 3" /></svg>upcoming</div>}
        </div>
      </div>

      <StatsPanels s={stats} refData={ref} years={selYears} />
    </div>
  )
}

export default MapPage
