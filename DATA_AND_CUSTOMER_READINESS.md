# Flyby — Data and Customer Readiness Workstream

**Company:** Flyby (samuel2064/Flyby)
**Status:** Active — Phase 1 research complete
**Budget:** $0/month
**Constraint:** No production deployments, no external outreach, no fabricated data/users/traction
**PaperclipAI version:** 2026.403.0

---

## 1. Problem Statement

Flyby's wait-time data is 100% crowdsourced ("crowd" source in Prisma schema). Airports with few or no traveler reports show no actionable wait time. The biggest commercial weakness is insufficient real-time airport wait-time data coverage.

---

## 2. Authorized Free Data Sources (Researched)

### 2.1 Security Wait Times — Primary Source

**Endpoint:** `GET https://securitywaittimes.com/wp-json/swt/v1/wait?iata=XXXX`
**Coverage:** 415–440 US airports
**Live feeds (operator direct):** DTW, EWR, JFK, LGA, PDX, PHX (6 airports)
**Modeled (TSA counts + base wait):** ~100 primary + ~340 simplified
**Unavailable:** ~2 airports
**License:** CC BY 4.0 — credit "Security Wait Times" with link
**Update cadence:** Live feeds every ~5 minutes; primary model recomputed per hour; simplified computed on request
**CORS:** `Access-Control-Allow-Origin: *` (browser-callable)
**Rate limit:** None stated; cache at least 60 seconds
**Auth:** No key, no sign-up required

**Response fields (per airport):**
| Field | Type | Description |
|-------|------|-------------|
| `iata` | string | Airport code |
| `name` | string | Airport name |
| `city`/`state` | string | Location |
| `standard_minutes` | number\|null | Standard lane wait minutes |
| `precheck_minutes` | number\|null | PreCheck lane wait minutes |
| `measurement` | enum | `live` \| `modelled` \| `unavailable` |
| `precheck_measurement` | enum | `live` \| `modelled` |
| `model` | enum | `primary` \| `simplified` \| null |
| `source` | string | Human-readable source description |
| `updated_at` | string | `YYYY-MM-DD HH:MM:SS` UTC (NOT ISO 8601) |
| `busiest_hour`/`quietest_hour` | string | Peak/off-peak for current weekday |

**Integration feasibility:** HIGH — CORS enabled, no auth, free, 415+ US airports, 6 with live operator feeds.

**Attribution requirement:** CC BY 4.0 — must credit "Security Wait Times" with link to site or airport page used.

---

### 2.2 FAA Airport Status Web Service (ASWS) — Secondary Source

**Coverage:** Major US airports
**Data:** Airport conditions, delays, ground stops, weather
**Format:** XML or JSON
**Auth:** None required (US government public API)
**Integration feasibility:** MEDIUM — provides delay/ground-stop status, not per-checkpoint wait minutes. Best as supplementary signal (delay → likely longer waits).

---

### 2.3 NYC Wait Times — Tertiary Source

**Endpoint:** `https://nycwaittimes.com/data`
**Coverage:** JFK, EWR, LGA + 27 other US airports
**License:** CC BY 4.0
**Collection:** ~1 minute intervals since April 2026
**Integration feasibility:** MEDIUM — overlaps with Security Wait Times coverage for NYC airports.

---

### 2.4 ACI World / SITA — Global (Not Recommended for Phase 1)

**ACI API Specification:** Global standard for checkpoint wait times. Requires airport operator participation.
**SITA Wait Time API:** Projected max wait minutes. Commercial API.
**Integration feasibility:** LOW for Phase 1 — requires partnerships, likely paid.

---

## 3. Five Pilot Airports (Selected)

Selected from the 6 airports with **live operator feeds** (not modeled estimates):

| Rank | Airport | Code | State | Data Quality | Source |
|------|---------|------|-------|-------------|--------|
| 1 | John F. Kennedy International | JFK | NY | Live operator feed | Security Wait Times |
| 2 | Newark Liberty International | EWR | NJ | Live operator feed | Security Wait Times |
| 3 | LaGuardia | LGA | NY | Live operator feed | Security Wait Times |
| 4 | Detroit Metropolitan Wayne County | DTW | MI | Live operator feed | Security Wait Times |
| 5 | Portland International | PDX | OR | Live operator feed | Security Wait Times |

**Alternate:** PHX (Phoenix Sky Harbor) — also has live feed.

**Rationale:** These 5 have live operator feeds (actual checkpoint sensor data, not model estimates), giving Flyby verifiable real-time data at major hubs with existing crowdsourced traffic.

---

## 4. Database Schema — Already Supports Official Data

The existing Prisma `WaitTime` model requires **no schema changes**:

| Field | Current Use | Official Data Mapping |
|-------|-------------|----------------------|
| `source` | `"crowd"`, `"pattern"` | `"official"` for Security Wait Times / FAA |
| `reportType` | `"standard"` | `"standard"` or `"precheck"` |
| `userId` | nullable | `null` for official/system ingested reports |
| `reportedAt` | DateTime | `updated_at` from source (needs format fix — see §6) |
| `checkpointId` | FK to Checkpoint | Map to checkpoint by name match |

**No migration required.** Official ingested reports use `userId: null` and `source: "official"`.

---

## 5. Timestamp Calculation Bug — Identified

**Bug:** Security Wait Times API returns `updated_at` as `"YYYY-MM-DD HH:MM:SS"` (space separator, no `T`, no `Z` timezone). JavaScript `Date.parse("2026-09-23 19:33:28")` returns `NaN` in strict environments.

**Impact:** All official ingested reports would be treated as `isHistorical() === true` (because `ageMs()` returns `null`), displaying "no recent report" and de-emphasizing live data.

**Fix needed in `packages/web/src/lib/dashboard.ts`:**

```ts
export function ageMs(reportedAt: string | null, now: number = Date.now()): number | null {
  if (!reportedAt) return null
  // Handle "YYYY-MM-DD HH:MM:SS" format (Security Wait Times API)
  let t = Date.parse(reportedAt)
  if (!Number.isFinite(t)) {
    t = Date.parse(reportedAt.replace(' ', 'T') + 'Z')
  }
  if (!Number.isFinite(t)) return null
  return Math.max(0, now - t)
}
```

**Also:** `formatObservationTime` uses `toDateString()` (local timezone) to compare observed date vs now. If `reportedAt` is UTC and viewer is in a different timezone near midnight, the date comparison can be wrong. Use UTC comparison:

```ts
const observedUtc = observed.toISOString().split('T')[0]
const nowUtc = new Date(now).toISOString().split('T')[0]
if (observedUtc === nowUtc) return `observed ${clock}`
```

---

## 6. Data Classification (Distinguish Four Types)

Every wait-time reading in Flyby must carry a visible classification:

| Type | Source Label | Visual Treatment | Freshness Threshold |
|------|-------------|------------------|-------------------|
| **Official Live** | `source: "official"`, `measurement: "live"` | Prominent, no de-emphasis | 30 min (existing) |
| **Official Modelled** | `source: "official"`, `measurement: "modelled"` | "Estimated" badge, de-emphasized | 30 min |
| **Crowdsourced** | `source: "crowd"` | Existing treatment, traveler-attributed | 30 min |
| **Historical/Pattern** | `source: "pattern"` | "Typical" label, clearly not current | N/A (historical) |
| **Prediction** | Model output | "Predicted" label, never shown as live | N/A |

**Rule:** Official live data never de-emphasized as "historical" unless older than 30 minutes. Crowdsourced and official data use the same freshness threshold.

---

## 7. Zero-Cost User Acquisition Strategy

| Tactic | Cost | Description |
|--------|------|-------------|
| CC BY 4.0 attribution | $0 | Credit Security Wait Times on every official data display |
| Airport operator outreach | $0 | Notify DTW, EWR, JFK, LGA, PDX that their live data is featured |
| Traveler communities | $0 | Reddit r/travel, r/aviation, FlyerTalk — authentic posts only |
| SEO | $0 | Airport-specific pages with live wait times + crowdsourced reports |
| Shareable report | $0 | "I just waited X min at JFK Terminal 4" share card |
| No dark patterns | $0 | No fake users, no fabricated reports, no inflated traction |

**Metric definition (do not fabricate):**
- **Data freshness:** % of pilot airports with reading < 30 min old
- **Accuracy:** Compare official vs crowdsourced variance at pilot airports
- **Airport coverage:** # airports with any data / # target airports
- **Genuine user participation:** # unique reporters per week (crowd only, never inflated)

---

## 8. Simplified Passenger Reporting

Current flow: Report sheet → checkpoint picker → wait time radio → lane picker → submit.

**Simplification opportunities:**
1. **One-tap report:** From airport page, default to last-used checkpoint, pre-select common wait (15 min), one submit tap
2. **SSE-connected reporting:** If SSE is open, skip the "live off" state and submit directly
3. **Post-flight prompt:** Optional "How was security?" after report submission (optional, not required)
4. **PreCheck toggle:** Single toggle to report PreCheck vs standard lane

---

## 9. Technical Implementation Plan (Not Deployed)

### Phase 1: Ingestion Service (Local Only)
- New server-side job in `packages/api/src/` that polls Security Wait Times `/wait` endpoint for 5 pilot airports
- Maps `iata` → airport code, writes `WaitTime` records with `source: "official"`, `userId: null`
- Fixes `updated_at` parsing for non-ISO 8601 format
- Runs on cron, respects 60-second cache hint
- Stores `updated_at` as `reportedAt` in ISO 8601 UTC

### Phase 2: Frontend Classification
- Update `Checkpoint.tsx`, `Airport.tsx`, `Dashboard.tsx`, `Home.tsx` to render source badge
- Apply timestamp fix (§5)
- Distinguish official vs crowdsourced visually

### Phase 3: Metrics Dashboard
- Track freshness, accuracy, coverage, participation
- No fabrication — metrics reflect actual system state

---

## 10. Existing Technical Release Blockers (Unchanged)

| # | Blocker | Owner Action Required |
|---|---------|----------------------|
| 1 | Enable branch protection on Nightlamp main | GitHub UI |
| 2 | Rotate `RENDER_API_KEY` for both repos | Render dashboard |
| 3 | Create Flyby PR from `fix/tir-1974-p2-remaining` → `main` | GitHub UI |
| 4 | Clerk JWT env vars for Nightlamp authenticated testing | Clerk dashboard |
| 5 | Flyby staging `DATABASE_URL` for Neon verification | Render dashboard |

Production deployment hold remains in effect across all companies.

---

## 11. Compliance

- [x] No fabrication of data, users, reports, or traction
- [x] $0/month budget
- [x] No production deployments
- [x] No external outreach without owner authorization
- [x] PaperclipAI pinned at 2026.403.0
- [x] CC BY 4.0 attribution for Security Wait Times data
- [x] Incident corrective PR kept separate from product release PR
