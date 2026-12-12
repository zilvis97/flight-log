import { lazy, Suspense } from 'react'
import { HashRouter, Navigate, NavLink, Route, Routes } from 'react-router-dom'
import { RefProvider } from './data/refContext'
import { FlightsPage } from './pages/FlightsPage'
import { ImportPage } from './pages/ImportPage'
import { FlightFormPage } from './pages/FlightFormPage'
import { SettingsPage, useSyncStatus } from './pages/SettingsPage'
import { sync } from './data/syncManager'

sync.start()

// MapLibre is large; load it only when the map is opened.
const MapPage = lazy(() => import('./pages/MapPage'))

function SyncDot() {
  const s = useSyncStatus()
  if (s.state === 'off') return null
  const color = { idle: 'bg-emerald-500', syncing: 'bg-sky-500 animate-pulse', error: 'bg-red-500', off: '' }[s.state]
  return <span title={s.message ?? s.state} className={`inline-block h-2 w-2 rounded-full ${color}`} />
}

function InboxBadge() {
  const n = useSyncStatus().inboxCount
  return n ? <span title={`${n} file${n > 1 ? 's' : ''} waiting in the email inbox`} className="ml-1.5 rounded-full bg-sky-600 px-1.5 text-xs font-semibold text-white">{n}</span> : null
}

const link = ({ isActive }: { isActive: boolean }) =>
  `px-3 py-1.5 rounded-md text-sm ${isActive ? 'bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-900' : 'text-zinc-600 hover:bg-zinc-200 dark:text-zinc-400 dark:hover:bg-zinc-800'}`

// HashRouter: GitHub Pages has no server-side rewrites.
export function App() {
  return (
    <HashRouter>
      <header className="sticky top-0 z-10 border-b border-zinc-200 bg-zinc-50/90 backdrop-blur dark:border-zinc-800 dark:bg-zinc-950/90">
        <nav className="mx-auto flex max-w-6xl items-center gap-1 px-4 py-2">
          <span className="mr-4 font-semibold">✈ Flight Log</span>
          <NavLink to="/" end className={link}>Map</NavLink>
          <NavLink to="/flights" className={link}>Flights</NavLink>
          <NavLink to="/import" className={link}>Import<InboxBadge /></NavLink>
          <NavLink to="/settings" className={link}>Settings</NavLink>
          <span className="ml-auto flex items-center gap-3"><SyncDot /><NavLink to="/flights/new" className="rounded-md bg-zinc-900 px-3 py-1.5 text-sm font-medium text-white hover:bg-zinc-700 dark:bg-zinc-100 dark:text-zinc-900">+ Add flight</NavLink></span>
        </nav>
      </header>
      <main className="mx-auto max-w-6xl px-4 py-6">
        <RefProvider>
          <Routes>
            <Route path="/" element={<Suspense fallback={<p className="text-zinc-500">Loading map…</p>}><MapPage /></Suspense>} />
            <Route path="/map" element={<Navigate to="/" replace />} />
            <Route path="/flights" element={<FlightsPage />} />
            <Route path="/flights/new" element={<FlightFormPage />} />
            <Route path="/flights/:id" element={<FlightFormPage key="edit" />} />
            <Route path="/import" element={<ImportPage />} />
            <Route path="/settings" element={<SettingsPage />} />
          </Routes>
        </RefProvider>
      </main>
    </HashRouter>
  )
}
