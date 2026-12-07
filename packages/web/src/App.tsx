import { Routes, Route, Link, NavLink, useParams, useNavigate, Navigate, useSearchParams } from 'react-router-dom'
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
import Profile from './pages/Profile'
import About from './pages/About'
import Privacy from './pages/Privacy'
import Terms from './pages/Terms'
import Contact from './pages/Contact'
import ProtectedRoute from './components/ProtectedRoute'
import ErrorBoundary from './components/ErrorBoundary'
import { OnboardingFlow } from './onboarding/OnboardingFlow'
import { ReportSheetProvider, useReportSheet } from './contexts/ReportSheetContext'
import OfflineStatus from './components/OfflineStatus'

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
      onSearchAgain={() => navigate('/search')}
      onBrowsePopular={() => navigate('/')}
    />
  )
}

function AirportRedirectRoute() {
  const { code } = useParams<{ code: string }>()
  return <Navigate to={`/airports/${code}`} replace />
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
        <header className="bg-brand text-white p-4 shadow-md">
        <div className="max-w-3xl mx-auto flex items-center justify-between">
          <Link to="/" className="text-xl font-bold tracking-tight min-h-11 inline-flex items-center px-2">
            Flyby
          </Link>
          <nav className="space-x-4 text-sm flex flex-wrap items-center gap-y-1">
            <NavLink to="/" end className={({ isActive }) => `min-h-11 inline-flex items-center px-2 ${isActive ? 'underline underline-offset-4 font-semibold' : 'hover:underline'}`}>Home</NavLink>
            <NavLink to="/search" className={({ isActive }) => `min-h-11 inline-flex items-center px-2 ${isActive ? 'underline underline-offset-4 font-semibold' : 'hover:underline'}`}>Search</NavLink>
            <NavLink to="/join" className={({ isActive }) => `min-h-11 inline-flex items-center px-2 ${isActive ? 'underline underline-offset-4 font-semibold' : 'hover:underline'}`}>Become a reporter</NavLink>
            {user ? (
              <>
                <NavLink to="/dashboard" className={({ isActive }) => `min-h-11 inline-flex items-center px-2 ${isActive ? 'underline underline-offset-4 font-semibold' : 'hover:underline'}`}>Dashboard</NavLink>
                <NavLink to="/profile" className={({ isActive }) => `min-h-11 inline-flex items-center px-2 ${isActive ? 'underline underline-offset-4 font-semibold' : 'hover:underline'}`}>Profile</NavLink>
                <button onClick={logout} className="hover:underline min-h-11 inline-flex items-center px-2">Log out</button>
              </>
            ) : (
              <>
                <NavLink to="/login" className={({ isActive }) => `min-h-11 inline-flex items-center px-2 ${isActive ? 'underline underline-offset-4 font-semibold' : 'hover:underline'}`}>Log in</NavLink>
                <NavLink to="/signup" className={({ isActive }) => `min-h-11 inline-flex items-center px-2 ${isActive ? 'underline underline-offset-4 font-semibold' : 'hover:underline'}`}>Sign up</NavLink>
              </>
            )}
          </nav>
        </div>
      </header>
      <InstallPrompt />
      <OfflineStatus />
      <main className="max-w-3xl mx-auto p-4">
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
            <Route path="/dashboard" element={<ProtectedRoute><Dashboard /></ProtectedRoute>} />
            <Route path="/profile" element={<ProtectedRoute><Profile /></ProtectedRoute>} />
            <Route path="/login" element={<Login />} />
            <Route path="/signup" element={<Signup />} />
            <Route path="/airport/:code" element={<AirportRedirectRoute />} />
            <Route path="/airports/:code" element={<AirportDetailRoute />} />
            <Route path="/checkpoint/:id" element={<Checkpoint />} />
            <Route path="/about" element={<About />} />
            <Route path="/privacy" element={<Privacy />} />
            <Route path="/terms" element={<Terms />} />
            <Route path="/contact" element={<Contact />} />
            <Route path="*" element={<NotFound />} />
          </Routes>
        </ErrorBoundary>
      </main>
      <footer
        data-testid="app-footer"
        className="mt-10 pb-6 text-center text-xs text-slate-500"
      >
        <p>Flyby — crowdsourced airport security wait times</p>
        <nav aria-label="Site information" className="mt-2 flex flex-wrap justify-center gap-x-3 gap-y-1">
          <NavLink to="/about" className={({ isActive }) => `min-h-[44px] min-w-[44px] inline-flex items-center justify-center underline underline-offset-2 hover:text-gray-900 transition ${isActive ? 'font-semibold text-gray-900' : ''}`}>
            About
          </NavLink>
          <NavLink to="/privacy" className={({ isActive }) => `min-h-[44px] min-w-[44px] inline-flex items-center justify-center underline underline-offset-2 hover:text-gray-900 transition ${isActive ? 'font-semibold text-gray-900' : ''}`}>
            Privacy
          </NavLink>
          <NavLink to="/terms" className={({ isActive }) => `min-h-[44px] min-w-[44px] inline-flex items-center justify-center underline underline-offset-2 hover:text-gray-900 transition ${isActive ? 'font-semibold text-gray-900' : ''}`}>
            Terms
          </NavLink>
          <NavLink to="/contact" className={({ isActive }) => `min-h-[44px] min-w-[44px] inline-flex items-center justify-center underline underline-offset-2 hover:text-gray-900 transition ${isActive ? 'font-semibold text-gray-900' : ''}`}>
            Contact
          </NavLink>
        </nav>
      </footer>
      </ReportSheetProvider>
    </div>
  )
}

export default App
