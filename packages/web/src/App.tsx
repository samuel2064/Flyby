import { Routes, Route, Link, useParams, useNavigate, Navigate, useSearchParams } from 'react-router-dom'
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
        <div className="max-w-7xl mx-auto flex items-center justify-between px-4 sm:px-6 lg:px-8">
          <Link to="/" className="text-xl font-bold tracking-tight min-h-11 inline-flex items-center px-2">
            Flyby
          </Link>
          <nav className="space-x-4 text-sm flex flex-wrap items-center gap-y-1 sm:space-x-6">
            <Link to="/" className="hover:underline min-h-11 inline-flex items-center px-2 sm:px-0">Home</Link>
            <Link to="/search" className="hover:underline min-h-11 inline-flex items-center px-2 sm:px-0">Search</Link>
            <Link to="/join" className="hover:underline min-h-11 inline-flex items-center px-2 sm:px-0">Become a reporter</Link>
            {user ? (
              <>
                <Link to="/dashboard" className="hover:underline min-h-11 inline-flex items-center px-2 sm:px-0">Dashboard</Link>
                <Link to="/profile" className="hover:underline min-h-11 inline-flex items-center px-2 sm:px-0">Profile</Link>
                <button onClick={logout} className="hover:underline min-h-11 inline-flex items-center px-2 sm:px-0">Log out</button>
              </>
            ) : (
              <>
                <Link to="/login" className="hover:underline min-h-11 inline-flex items-center px-2 sm:px-0">Log in</Link>
                <Link to="/signup" className="hover:underline min-h-11 inline-flex items-center px-2 sm:px-0">Sign up</Link>
              </>
            )}
          </nav>
        </div>
      </header>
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
        <nav className="mt-2 flex flex-wrap justify-center gap-4 text-xs">
          <Link to="/privacy" className="hover:underline">Privacy</Link>
          <Link to="/terms" className="hover:underline">Terms</Link>
          <Link to="/contact" className="hover:underline">Contact</Link>
          <Link to="/about" className="hover:underline">About</Link>
        </nav>
      </footer>
      </ReportSheetProvider>
    </div>
  )
}

export default App
