import { Routes, Route, Link, useParams, useNavigate, Navigate, useSearchParams, useLocation } from 'react-router-dom'
import { useState, useEffect } from 'react'
import { useAuth } from './contexts/AuthContext'
import { PublicDashboard } from './components/PublicDashboard'
import { AirportDetail } from './components/AirportDetail'
import Checkpoint from './pages/Checkpoint'
import Search from './pages/Search'
import Join from './pages/Join'
import Dashboard from './pages/Dashboard'
import NotFound from './pages/NotFound'
import Login from './pages/Login'
import Signup from './pages/Signup'
import { PrivacyPage as Privacy } from './pages/Privacy'
import { TermsPage as Terms } from './pages/Terms'
import { ContactPage as Contact } from './pages/Contact'
import { AboutPage as About } from './pages/About'
import Profile from './pages/Profile'
import ProtectedRoute from './components/ProtectedRoute'
import ErrorBoundary from './components/ErrorBoundary'
import { OnboardingFlow } from './onboarding/OnboardingFlow'
import { ReportSheetProvider, useReportSheet } from './contexts/ReportSheetContext'

interface BeforeInstallPromptEvent extends Event {
  prompt(): Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

function InstallPrompt() {
  const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(null)
  const [visible, setVisible] = useState(false)

  useEffect(() => {
    const handler = (e: Event) => {
      e.preventDefault()
      setDeferredPrompt(e as BeforeInstallPromptEvent)
      setVisible(true)
    }
    window.addEventListener('beforeinstallprompt', handler)
    return () => window.removeEventListener('beforeinstallprompt', handler)
  }, [])

  const handleInstall = () => {
    if (!deferredPrompt) return
    void deferredPrompt.prompt()
    void deferredPrompt.userChoice.then(() => setVisible(false))
  }

  if (!visible) return null

  return (
    <div className="bg-brand text-white px-4 py-2 flex items-center justify-between">
      <span>Install Flyby for offline access</span>
      <div className="space-x-2">
        <button onClick={handleInstall} className="bg-white text-brand px-3 py-2 rounded text-sm font-semibold min-h-[44px] focus:outline-none focus:ring-2 focus:ring-brand-500">
          Install
        </button>
        <button onClick={() => setVisible(false)} className="text-sm underline min-h-[44px] px-3 py-2 focus:outline-none focus:ring-2 focus:ring-white">
          Dismiss
        </button>
      </div>
    </div>
  )
}

function AirportDetailRoute() {
  const { code } = useParams<{ code: string }>()
  const navigate = useNavigate()
  const { openReportSheet } = useReportSheet()
  const [searchParams] = useSearchParams()
  // Recruitment deep-link (TIR-1779): the launch page (/join) sends travelers
  // to `/airports/ATL?report=1` so the 10-second report flow starts on
  // arrival instead of making them hunt for the report button. The effect is
  // keyed on the raw param so a re-render never re-opens a sheet the traveler
  // just closed.
  const reportParam = searchParams.get('report')
  const airportCode = code?.toUpperCase() ?? ''
  useEffect(() => {
    if (reportParam === '1' && airportCode) openReportSheet(airportCode)
  }, [reportParam, airportCode, openReportSheet])
  if (!code) return <NotFound />
  return (
    <AirportDetail
      code={airportCode}
      onBack={() => navigate('/')}
    />
  )
}

function AirportRedirectRoute() {
  const { code } = useParams<{ code: string }>()
  return <Navigate to={`/airports/${code}`} replace />
}

function Header({ user, logout }: { user: unknown; logout: () => void }) {
  const [menuOpen, setMenuOpen] = useState(false)
  const location = useLocation()

  useEffect(() => {
    setMenuOpen(false)
  }, [location.pathname])

  useEffect(() => {
    if (!menuOpen) return
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMenuOpen(false)
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [menuOpen])

  const focusRing =
    'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white'
  const desktopLink = `hover:underline min-h-11 inline-flex items-center px-2 sm:px-0 ${focusRing}`
  const mobileLink = `hover:underline min-h-11 w-full inline-flex items-center px-2 text-left ${focusRing}`

  const navItems = [
    { to: '/', label: 'Home' },
    { to: '/search', label: 'Search' },
    { to: '/join', label: 'Become a reporter' },
    ...(user
      ? [
          { to: '/dashboard', label: 'Dashboard' },
          { to: '/profile', label: 'Profile' },
        ]
      : [
          { to: '/login', label: 'Log in' },
          { to: '/signup', label: 'Sign up' },
        ]),
  ]

  return (
    <header className="bg-brand text-white p-4 shadow-md">
      <div className="max-w-7xl mx-auto flex items-center justify-between px-4 sm:px-6 lg:px-8">
        <Link to="/" className={`text-xl font-bold tracking-tight min-h-11 inline-flex items-center px-2 ${focusRing}`}>
          Flyby
        </Link>
        <button
          type="button"
          className={`sm:hidden min-h-11 min-w-11 inline-flex items-center justify-center rounded ${focusRing}`}
          aria-expanded={menuOpen}
          aria-controls="mobile-nav"
          aria-label={menuOpen ? 'Close menu' : 'Open menu'}
          onClick={() => setMenuOpen((open) => !open)}
        >
          <svg className="h-6 w-6" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} aria-hidden="true" focusable="false">
            {menuOpen ? (
              <path d="M6 6l12 12M18 6L6 18" strokeLinecap="round" />
            ) : (
              <path d="M4 7h16M4 12h16M4 17h16" strokeLinecap="round" />
            )}
          </svg>
        </button>
        <nav aria-label="Primary" className="hidden sm:flex space-x-4 text-sm flex-wrap items-center gap-y-1 sm:space-x-6">
          {navItems.map((item) => (
            <Link key={item.to} to={item.to} className={desktopLink}>
              {item.label}
            </Link>
          ))}
          {user ? (
            <button type="button" onClick={logout} className={desktopLink}>
              Log out
            </button>
          ) : null}
        </nav>
      </div>
      {menuOpen && (
        <nav id="mobile-nav" aria-label="Mobile" className="sm:hidden max-w-7xl mx-auto mt-3 px-4 flex flex-col border-t border-white/20 pt-2">
          {navItems.map((item) => (
            <Link key={item.to} to={item.to} className={mobileLink}>
              {item.label}
            </Link>
          ))}
          {user ? (
            <button type="button" onClick={logout} className={mobileLink}>
              Log out
            </button>
          ) : null}
        </nav>
      )}
    </header>
  )
}

function App() {
  const { user, logout } = useAuth()
  const navigate = useNavigate()
  const [onboardingComplete, setOnboardingComplete] = useState<boolean | null>(null)

  useEffect(() => {
    setOnboardingComplete(localStorage.getItem('flyby.onboarding.complete') === 'true')
  }, [])

  if (onboardingComplete === null) return null
  if (!onboardingComplete) {
    return (
      <div className="min-h-screen bg-slate-50 dark:bg-slate-900">
        <OnboardingFlow
          onComplete={() => setOnboardingComplete(true)}
          onSkip={() => setOnboardingComplete(true)}
        />
      </div>
    )
  }

  return (
    <div className="min-h-screen bg-gray-50 text-gray-900">
      <ReportSheetProvider>
        <Header user={user} logout={logout} />
      <InstallPrompt />
      <main className="max-w-7xl mx-auto p-4 sm:p-6 lg:p-8">
        <ErrorBoundary>
          <Routes>
            <Route
              path="/"
              element={
                <PublicDashboard
                  onSelectAirport={(a) => navigate(`/airports/${a.airport}`)}
                />
              }
            />
            <Route path="/search" element={<Search />} />
            <Route path="/join" element={<Join />} />
            {/* TIR-2018 (P2 finding 19): legacy duplicate reporter route — one canonical /join only. */}
            <Route path="/reporter" element={<Navigate to="/join" replace />} />
            <Route path="/dashboard" element={<ProtectedRoute><Dashboard /></ProtectedRoute>} />
            <Route path="/profile" element={<ProtectedRoute><Profile /></ProtectedRoute>} />
            <Route path="/login" element={<Login />} />
            <Route path="/signup" element={<Signup />} />
            <Route path="/airport/:code" element={<AirportRedirectRoute />} />
            <Route path="/airports/:code" element={<AirportDetailRoute />} />
            <Route path="/checkpoint/:id" element={<Checkpoint />} />
            <Route path="/privacy" element={<Privacy />} />
            <Route path="/terms" element={<Terms />} />
            <Route path="/contact" element={<Contact />} />
            <Route path="/about" element={<About />} />
            <Route path="*" element={<NotFound />} />
          </Routes>
        </ErrorBoundary>
      </main>
      <footer
        data-testid="app-footer"
        className="mt-10 pb-6 text-center text-xs text-slate-500"
      >
        Flyby — crowdsourced airport security wait times
        <nav className="mt-2 flex flex-wrap justify-center gap-x-4 gap-y-1 text-xs">
          <Link to="/privacy" className="hover:underline min-h-11 inline-flex items-center justify-center px-2">Privacy</Link>
          <Link to="/terms" className="hover:underline min-h-11 inline-flex items-center justify-center px-2">Terms</Link>
          <Link to="/contact" className="hover:underline min-h-11 inline-flex items-center justify-center px-2">Contact</Link>
          <Link to="/about" className="hover:underline min-h-11 inline-flex items-center justify-center px-2">About</Link>
        </nav>
      </footer>
      </ReportSheetProvider>
    </div>
  )
}

export default App
