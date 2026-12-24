import { Link, NavLink, Outlet, Route, Routes, useLocation } from 'react-router-dom'
import './App.css'
import { ErrorState } from './components/feedback/ResourceState'
import { LiveScoresPage } from './pages/LiveScoresPage'
import { Icon, type IconName } from './components/Icon'
import { MatchCentrePage } from './pages/MatchCentrePage'
import { SeriesDetailPage, SeriesDirectoryPage } from './pages/SeriesPages'
import { TeamDetailPage, TeamDirectoryPage } from './pages/TeamPages'
import { PlayerDetailPage, PlayerDirectoryPage } from './pages/PlayerPages'
import { AuthPage } from './pages/AuthPage'
import { useAuth } from './auth/useAuth'

const primaryLinks = [
  { to: '/', label: 'Live', end: true, icon: 'activity' as const },
  { to: '/matches', label: 'Matches', icon: 'calendar' as const },
  { to: '/series', label: 'Series', icon: 'trophy' as const },
]

const desktopLinks = [
  ...primaryLinks,
  { to: '/teams', label: 'Teams' },
  { to: '/players', label: 'Players' },
]

function Brand() {
  return (
    <NavLink className="brand" to="/" aria-label="Krikbuzz Live home">
      <span className="brand__mark" aria-hidden="true">K</span>
      <span className="brand__word">Krikbuzz<span>Live</span></span>
    </NavLink>
  )
}

function NavigationLink({ to, label, end = false, icon }: { to: string; label: string; end?: boolean; icon?: IconName }) {
  return (
    <NavLink
      to={to}
      end={end}
      aria-label={label}
      className={({ isActive }: { isActive: boolean }) => `navigation-link${isActive ? ' is-active' : ''}`}
    >
      {icon && <Icon name={icon} className="navigation-icon" />}
      <span className="navigation-link__label">{label}</span>
    </NavLink>
  )
}

function FoundationShell() {
  const location = useLocation()
  const { session, signOut } = useAuth()
  const returnTo = encodeURIComponent(`${location.pathname}${location.search}`)
  return (
    <div className="app-shell">
      <a className="skip-link" href="#main-content">Skip to content</a>
      <header className="site-header">
        <div className="site-header__inner">
          <Brand />
          <nav className="desktop-navigation" aria-label="Main navigation">
            {desktopLinks.map((link) => <NavigationLink key={link.to} {...link} />)}
          </nav>
          {session ? <div className="account-nav"><span title={session.user.email}>{session.user.name}</span><button type="button" onClick={signOut}>Sign out</button></div> : <Link className="account-link" to={`/auth?returnTo=${returnTo}`}>Sign in</Link>}
        </div>
      </header>

      <main className="main-content" id="main-content" tabIndex={-1}>
        <Outlet />
      </main>

      <nav className="mobile-navigation" aria-label="Main navigation">
        {primaryLinks.map((link) => <NavigationLink key={link.to} {...link} />)}
        <NavigationLink to="/more" label="More" icon="menu" />
      </nav>
    </div>
  )
}

function FoundationPlaceholder({ title }: { title: string }) {
  return (
    <section className="foundation-placeholder" aria-labelledby="page-title">
      <p className="eyebrow">Krikbuzz Live</p>
      <h1 id="page-title">{title}</h1>
      <p className="foundation-note">This is the navigation and design foundation. Product views will be added in focused milestones and will use persisted match information.</p>
    </section>
  )
}

function NotFound() {
  return (
    <section className="foundation-placeholder" aria-labelledby="page-title">
      <p className="eyebrow">Krikbuzz Live</p>
      <h1 id="page-title">Page not found</h1>
      <ErrorState title="That destination is unavailable" description="Choose a section from the navigation to continue." />
    </section>
  )
}

function MorePage() {
  return <section className="foundation-placeholder discovery-more" aria-labelledby="more-title">
    <p className="eyebrow">Explore Krikbuzz</p><h1 id="more-title">More cricket</h1>
    <nav aria-label="More cricket directories"><Link to="/teams">Teams <span aria-hidden="true">→</span></Link><Link to="/players">Players <span aria-hidden="true">→</span></Link></nav>
  </section>
}

function App() {
  return (
    <Routes>
      <Route element={<FoundationShell />}>
        <Route index element={<LiveScoresPage />} />
        <Route path="matches" element={<LiveScoresPage />} />
        <Route path="matches/:id" element={<MatchCentrePage />} />
        <Route path="matches/*" element={<FoundationPlaceholder title="Matches" />} />
        <Route path="series" element={<SeriesDirectoryPage />} />
        <Route path="series/:id" element={<SeriesDetailPage />} />
        <Route path="teams" element={<TeamDirectoryPage />} />
        <Route path="teams/:id" element={<TeamDetailPage />} />
        <Route path="players" element={<PlayerDirectoryPage />} />
        <Route path="players/:id" element={<PlayerDetailPage />} />
        <Route path="more" element={<MorePage />} />
        <Route path="auth" element={<AuthPage />} />
        <Route path="*" element={<NotFound />} />
      </Route>
    </Routes>
  )
}

export default App
