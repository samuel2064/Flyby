# @flyby/web

Flyby traveler PWA — airport security checkpoint wait times reported by travelers, with the observation age shown on every reading. React 19 + Vite + Tailwind CSS (PostCSS pipeline), React Router 7, vite-plugin-pwa.

## Quick start

```bash
npm install                 # from monorepo root (npm workspaces)
npm run dev --workspace=@flyby/web        # dev server on :3000, proxies /api to :3001
npm run build --workspace=@flyby/web      # tsc + vite build (emits dist/ + service worker)
npm run test --workspace=@flyby/web       # vitest (jsdom unit tests)
npm run lint --workspace=@flyby/web       # eslint src/
```

The API base URL defaults to same-origin relative paths (Vite dev proxy → `localhost:3001`). For static deploys targeting a remote API, set `VITE_API_BASE_URL`; every fetch/EventSource call is prefixed via `src/lib/apiUrl.ts` and the service worker's cache patterns follow it (see `vite.config.ts`).

## Routes (src/pages/, src/App.tsx)

| Route | Screen | Purpose |
| --- | --- | --- |
| `/` | `components/PublicDashboard.tsx` | Dashboard across all airports (stats-first surface, every reading shows its observation age) |
| `/search` | `pages/Search.tsx` + `components/AirportSearch.tsx` | Airport search with text + geolocation ("Find nearby airports"), debounced |
| `/airports/:code` | `components/AirportDetail.tsx` | Airport overview: checkpoints cards with latest wait, stats drill page (`/airport/:code` aliases here) |
| `/checkpoint/:id` | `pages/Checkpoint.tsx` | Checkpoint detail: current wait, history, hourly forecast with confidence + best-time chips |
| `/dashboard` | `pages/Dashboard.tsx` (protected) | Signed-in dashboard: SSE updates and the signed-in checkpoint list |
| `/profile` | `pages/Profile.tsx` (protected) | Notification preferences editor: DND hours, threshold, spike sensitivity, leave-now multiplier, cooldown |
| `/login`, `/signup` | `pages/Login.tsx`, `pages/Signup.tsx` | JWT auth (`contexts/AuthContext.tsx`, guarded by `components/ProtectedRoute.tsx`) |
| `*` | `pages/NotFound.tsx` | 404 with back-to-home |

First-visit onboarding (`src/onboarding/`: tutorial carousel, location permission prompt, airport selector) gates the app until completed or skipped (`flyby.onboarding.complete` in localStorage).

## Component map (src/components/)

- **Core surfaces**: `PublicDashboard` (home), `AirportDetail`, `AirportSearch`, `DataVisualization`, `FilterBar`, `FeatureCard`/`FeatureHighlight`/`InfoSection`/`ActionButton` (marketing/landing atoms)
- **Reporting flow**: `ReportSheet` (+ `contexts/ReportSheetContext.tsx`) and `ReportModal` — Standard / TSA PreCheck / CLEAR lane choice (`lib/lane.ts`), minute chips + custom input, submission via `lib/reportCheckpoint.ts` (a report is filed when the traveler is online; nothing is queued offline)
- **States**: `LoadingState`, `ErrorState`, `EmptyState`, `OfflineStatus`, `Skeleton` (cold-start skeletons), and `components/states/` (offline, network error, API unavailable, rate limited with countdown, malformed response, no checkpoints, no reports, permission denied) — every screen fails honestly, no fabricated data
- **Alert settings**: `NotificationPreferences` (the saved threshold/spike/cooldown sliders; push alerts are not deliverable in this release, so the UI says so)
- **Crash protection**: `ErrorBoundary` (catch-all crash protection)

## Data layer (src/api/, src/hooks/, src/lib/)

- `api/client.ts` — shared fetch client; feature modules: `waitTimes`, `forecasts`, `history`, `summary`, `types`
- Hooks: `useApi` (fetch with loading/error/abort), `useApiMutation` (POST/PUT/PATCH/DELETE), `useDebounce`, `useSse` (real-time updates), `useRefreshInterval`, `usePushNotification` (VAPID push), `useOfflineQueue`
- Offline: `lib/offlineQueue.ts` + `hooks/useOfflineQueue.ts` are not wired into the traveler report flow - reports are filed online only, so the app never promises offline reporting; `OfflineStatus` surfaces the connection state
- Dashboard helpers: `lib/dashboard.ts` (staleness `isStale`/`formatAge`, severity thresholds green ≤15 / yellow ≤30 / red >30 min), `lib/latestPerCheckpoint.ts`, `lib/chartPoints.ts`

## PWA

`vite.config.ts` configures `vite-plugin-pwa` (`generateSW`, autoUpdate): manifest, icons, install prompt (`App.tsx` `InstallPrompt`), offline precache of the app shell. Wait-time API responses are deliberately never cached - a traveler offline sees an honest offline state, not a stale wait. Tailwind compiles through PostCSS (`postcss.config.js`, restored in TIR-469 — do not reintroduce an esbuild CSS transformer).

## Testing

Vitest + jsdom + Testing Library under `tests/` (one file per module). Cover screens, states, hooks, offline queue (IndexedDB via `fake-indexeddb`), SSE, rate-limit feedback, report flow, and a11y regressions (contrast, 44px touch targets). `npm test` must stay green before any merge.

## Legacy (unrouted, pending product decision)

`pages/Home.tsx` and `pages/Airport.tsx` (per-checkpoint best-time chips) are fully tested but unrouted: `/` and `/airports/:code` are served by `PublicDashboard`/`AirportDetail`. See `docs/MVP-FEATURES.md` in the monorepo root.
