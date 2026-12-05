import { useStore, type View } from './store'
import MapPage from './views/MapPage'
import ValidationPage from './views/ValidationPage'
import AboutPage from './views/AboutPage'

const TABS: { id: View; label: string }[] = [
  { id: 'map', label: 'Map' },
  { id: 'validation', label: 'Validation' },
  { id: 'about', label: 'About' },
]

export default function App() {
  const view = useStore((s) => s.view)
  const setView = useStore((s) => s.setView)
  return (
    <div className="app">
      <header className="topbar">
        <a className="brand" href="#/map" onClick={() => setView('map')}>
          <img src="/favicon.svg" alt="" height={28} />
          <span className="wordmark">archa</span>
        </a>
        <nav className="tabs">
          {TABS.map((t) => (
            <button key={t.id} className={view === t.id ? 'tab active' : 'tab'} onClick={() => setView(t.id)}>
              {t.label}
            </button>
          ))}
        </nav>
        <span className="topbar-note">Forest loss 2018 → 2025, Bostanlyk and Zaamin</span>
      </header>
      <main className="main">
        {view === 'map' && <MapPage />}
        {view === 'validation' && <ValidationPage />}
        {view === 'about' && <AboutPage />}
      </main>
    </div>
  )
}
