import { useState, useEffect, useCallback, useMemo } from 'react';
import { Link } from 'react-router-dom';
import { useOfflineQueue } from '../hooks/useOfflineQueue';
import { useApi } from '../hooks/useApi';
import { apiUrl } from '../lib/apiUrl';
import { useSse } from '../hooks/useSse';
import { useRefreshInterval } from '../hooks/useRefreshInterval';
import {
  formatAge,
  formatMinutes,
  formatObservationTime,
  freshnessState,
  isHistorical,
  severityFor,
  SEVERITY_SPECS,
} from '../lib/dashboard';
import { FreshnessBadge } from '../components/FreshnessBadge';
import { SkeletonCard } from '../components/Skeleton';
import { laneLabel, laneBadgeClass } from '../lib/lane';
import { REPORT_ACTION_ID, useReportSheet } from '../contexts/ReportSheetContext';

interface Checkpoint {
  id: string;
  airportCode: string;
  airportName: string;
  code: string;
  name: string;
  terminal: string | null;
  latestWaitTimeMinutes: number | null;
  latestReportedAt: string | null;
  source: string | null;
  reportType?: string | null;
  reportCount?: number | null;
}

interface SseUpdate {
  checkpointId: string;
  minutes: number;
  source: string;
  reportedAt: string;
}

// rev-5 display conventions (TIR-1431 A-2): the wait value carries the
// severity band shade (-800 shades, all >= 4.5:1), the chip carries the same
// severity as text (color is never the only signal), and readings older than
// 3h are de-emphasized plus badged "Stale" - never hidden, never presented
// as live.
function SeverityWait({ minutes, reportedAt, reportCount }: { minutes: number | null; reportedAt: string | null; reportCount?: number | null }) {
  const hasWait = minutes !== null;
  const severity = severityFor(minutes);
  const spec = SEVERITY_SPECS[severity];
  const freshness = freshnessState(reportedAt, hasWait);
  const stale = hasWait && isHistorical(reportedAt);
  const age = formatAge(reportedAt);
  const observed = formatObservationTime(reportedAt);

  if (!hasWait) {
    return (
      <div className="text-right">
        <p className="text-sm text-slate-600">No reports yet</p>
        <FreshnessBadge state={freshness} testId="home-checkpoint-freshness-badge" />
      </div>
    );
  }

  return (
    <div className="text-right">
      <p
        data-testid="home-checkpoint-wait"
        className={`text-2xl ${stale ? 'font-medium text-slate-600' : `font-bold ${spec.valueClass}`}`}
      >
        {formatMinutes(minutes)}
      </p>
      <p className="mt-1 flex flex-wrap items-center justify-end gap-1.5">
        <span
          data-testid={`home-checkpoint-severity-${severity}`}
          className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-semibold ${spec.chipClass}`}
        >
          <span aria-hidden="true" className={`h-2 w-2 rounded-full ${spec.badgeClass}`} />
          {spec.label}
        </span>
        <FreshnessBadge state={freshness} testId="home-checkpoint-freshness-badge" />
      </p>
      <p className="text-xs text-slate-600">
        {observed} · {age}
        {typeof reportCount === 'number' && ` · ${reportCount} report${reportCount === 1 ? '' : 's'}`}
      </p>
    </div>
  );
}

type AirportGroup = {
  code: string;
  name: string;
  checkpoints: Checkpoint[];
  avgWaitTime: number | null;
};

function groupByAirport(checkpoints: Checkpoint[]): AirportGroup[] {
  const map = new Map<string, AirportGroup>();
  for (const cp of checkpoints) {
    const existing = map.get(cp.airportCode);
    if (existing) {
      existing.checkpoints.push(cp);
      const times = existing.checkpoints.map((c) => c.latestWaitTimeMinutes).filter((m): m is number => m !== null);
      existing.avgWaitTime = times.length > 0 ? Math.round(times.reduce((a, b) => a + b, 0) / times.length) : null;
    } else {
      map.set(cp.airportCode, {
        code: cp.airportCode,
        name: cp.airportName,
        checkpoints: [cp],
        avgWaitTime: cp.latestWaitTimeMinutes,
      });
    }
  }
  return Array.from(map.values()).sort((a, b) => a.code.localeCompare(b.code));
}

export default function Home() {
  const { openReportSheet } = useReportSheet()
  const [search, setSearch] = useState('')
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const { isOnline, pendingCount, syncQueue } = useOfflineQueue();
  const { data, loading, error, isRevalidating, refetch } = useApi<Checkpoint[]>('/api/checkpoints', []);
  const checkpoints = useMemo(() => data ?? [], [data]);

  // Auto-refresh every 30 seconds while the page is visible
  useRefreshInterval(() => {
    refetch();
  }, 30_000);

  // Submit a queued report to the API
  const submitReport = useCallback(async ({ checkpointId, minutes, source, reportType, reportedAt }: { checkpointId: string; minutes: number; source: string; reportType?: string; reportedAt: string }): Promise<boolean> => {
    try {
      const res = await fetch(apiUrl(`/api/checkpoints/${checkpointId}/wait-times`), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ minutes, source, reportType, reportedAt }),
      });
      return res.ok;
    } catch {
      return false;
    }
  }, []);

  // Sync queue when coming back online
  useEffect(() => {
    if (isOnline) {
      void syncQueue(submitReport);
    }
  }, [isOnline, syncQueue, submitReport]);

  // SSE for real-time updates
  const { data: sseData, status: sseStatus, isPolling } = useSse<SseUpdate>(
    '/api/checkpoints/stream',
    {
      pollUrl: '/api/checkpoints',
      pollInterval: 30000,
      pollParser: () => ({ checkpointId: '', minutes: Date.now(), source: 'poll', reportedAt: new Date().toISOString() }),
    }
  );

  useEffect(() => {
    if (sseData?.source === 'poll') {
      refetch();
    } else if (sseData?.checkpointId && sseData.minutes !== undefined) {
      refetch();
    }
  }, [sseData, refetch]);

  // Group and filter logic
  const grouped = useMemo(() => groupByAirport(checkpoints), [checkpoints]);

  const filtered = useMemo(() => {
    const s = search.trim().toLowerCase();
    if (!s) return grouped;
    return grouped
      .map((g) => ({
        ...g,
        checkpoints: g.checkpoints.filter(
          (cp) =>
            cp.airportCode.toLowerCase().includes(s) ||
            cp.airportName.toLowerCase().includes(s) ||
            cp.name.toLowerCase().includes(s),
        ),
      }))
      .filter((g) => g.checkpoints.length > 0);
  }, [grouped, search]);

  const toggleExpanded = useCallback((code: string) => {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(code)) {
        next.delete(code);
      } else {
        next.add(code);
      }
      return next;
    });
  }, []);

  if (loading) return (
    <div className="space-y-3">
      {[...Array(5)].map((_, i) => <SkeletonCard key={i} />)}
    </div>
  );

  return (
    <div>
      <div className="flex items-center justify-between mb-4">
        <div>
          <h2 className="text-2xl font-bold">Current wait times</h2>
          <button
            type="button"
            id={REPORT_ACTION_ID}
            data-testid={REPORT_ACTION_ID}
            onClick={() => {
              const code = filtered[0]?.code ?? ''
              openReportSheet(code)
            }}
            aria-label="Report a wait time"
            className="mt-2 inline-flex items-center justify-center gap-2 rounded-xl bg-brand-600 text-white px-4 py-2 text-sm font-semibold min-h-11 hover:bg-brand-700 focus:outline-none focus:ring-2 focus:ring-white"
          >
            Report a wait time
          </button>
        </div>
        <div className="flex items-center gap-2">
          {isRevalidating && (
            <span className="text-xs bg-blue-50 text-blue-600 px-2 py-1 rounded flex items-center gap-1" data-testid="revalidating-status">
              <span className="w-2 h-2 rounded-full bg-blue-500 animate-pulse inline-block" /> Updating…
            </span>
          )}
          {sseStatus === 'open' && !isPolling && (
            <span className="text-xs bg-green-100 text-green-800 px-2 py-1 rounded flex items-center gap-1" data-testid="sse-status">
              <span className="w-2 h-2 rounded-full bg-green-500 animate-pulse inline-block" /> Live
            </span>
          )}
          {sseStatus === 'connecting' && (
            <span className="text-xs bg-yellow-100 text-yellow-800 px-2 py-1 rounded">Connecting…</span>
          )}
          {sseStatus === 'error' && !isPolling && (
            <span className="text-xs bg-red-100 text-red-800 px-2 py-1 rounded">Live off</span>
          )}
          {isPolling && (
            <span className="text-xs bg-blue-100 text-blue-800 px-2 py-1 rounded flex items-center gap-1">
              <span className="w-2 h-2 rounded-full bg-blue-500 inline-block" /> Polling
            </span>
          )}
          {!isOnline && (
            <span className="text-xs bg-yellow-100 text-yellow-800 px-2 py-1 rounded">Offline</span>
          )}
          {pendingCount > 0 && (
            <span className="text-xs bg-blue-100 text-blue-800 px-2 py-1 rounded">{pendingCount} pending</span>
          )}
        </div>
      </div>
      {error && <p className="text-red-600 text-sm mb-4">{error}</p>}

      {/* Search */}
      <div className="mb-4">
          <input
            type="text"
            placeholder="Search airport or checkpoint…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="w-full min-h-[44px] px-4 py-2 border border-slate-200 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-brand focus:border-transparent"
            data-testid="home-search"
          />
      </div>

      {/* Results */}
      <div className="space-y-3">
        {filtered.length === 0 && (
          <div className="text-center py-8 text-slate-600">
            <p className="text-lg">No checkpoints found</p>
            <p className="text-sm mt-1">Try a different search term</p>
          </div>
        )}

        {filtered.map((group) => {
          const isExpanded = expanded.has(group.code);
          return (
            <div key={group.code} className="bg-white rounded-lg shadow overflow-hidden">
              {/* Airport header */}
              <button
                type="button"
                onClick={() => toggleExpanded(group.code)}
                className="w-full flex items-center justify-between p-4 hover:bg-slate-50 transition min-h-[44px] focus:outline-none focus:ring-2 focus:ring-brand-500"
                aria-expanded={isExpanded}
                data-testid={`airport-header-${group.code}`}
              >
                <div className="flex items-center gap-3">
                  <span className="text-2xl font-bold text-brand w-16 text-center">
                    {group.code}
                  </span>
                  <div className="text-left">
                    <p className="font-semibold text-slate-900">{group.name}</p>
                    <p className="text-sm text-slate-600">
                      {group.avgWaitTime !== null ? `Avg wait: ${group.avgWaitTime} min` : 'No recent data'}
                    </p>
                  </div>
                </div>
                <span className={`text-lg text-slate-600 transition-transform ${isExpanded ? 'rotate-180' : ''}`}>
                  ▼
                </span>
              </button>
              {/* Checkpoint list */}
              {isExpanded && (
                <div className="border-t border-gray-100" data-testid={`airport-checkpoints-${group.code}`}>
                  {group.checkpoints.map((cp) => (
                    <div key={cp.id} className="p-4 border-b border-gray-50 last:border-b-0">
                      <div className="flex items-start justify-between gap-3">
                        <div className="flex-1">
                          <p className="text-sm text-slate-600">Terminal {cp.terminal || 'N/A'}</p>
                          <h3 className="text-lg font-semibold text-slate-900">{cp.name}</h3>
                        </div>
                        <SeverityWait
                          minutes={cp.latestWaitTimeMinutes}
                          reportedAt={cp.latestReportedAt}
                          reportCount={cp.reportCount}
                        />
                      </div>
                      <p className="mt-1 text-xs text-slate-600">
                        {cp.source || 'unknown'}
                        {laneLabel(cp.reportType) && (
                          <span className={`ml-1 px-1.5 py-0.5 rounded font-medium ${laneBadgeClass(cp.reportType)}`} data-testid="lane-badge">
                            {laneLabel(cp.reportType)}
                          </span>
                        )}
                      </p>
                      <div className="flex items-center justify-between mt-3">
                        <Link
                          to={`/airports/${cp.airportCode.toLowerCase()}`}
                          className="inline-flex min-h-11 items-center rounded-lg text-sm font-semibold text-brand-700 hover:underline focus:outline-none focus:ring-2 focus:ring-brand-500"
                        >
                          View airport →
                        </Link>
                        <a
                          href={`#${REPORT_ACTION_ID}`}
                          className="inline-flex min-h-11 items-center rounded-xl bg-brand px-3 text-sm font-semibold text-white hover:bg-brandDark transition focus:outline-none focus:ring-2 focus:ring-white"
                        >
                          Report time
                        </a>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
