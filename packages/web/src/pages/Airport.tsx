import { useEffect, useCallback } from "react";
import { useParams, Link } from "react-router-dom";
import { useApi } from "../hooks/useApi";
import { useSse } from "../hooks/useSse";
import { apiUrl } from "../lib/apiUrl";
import { useOfflineQueue } from "../hooks/useOfflineQueue";
import type { StatisticsThresholds } from "../api/summary";
import {
  formatAge,
  formatMinutes,
  formatObservationTime,
  freshnessState,
  isHistorical,
  hasEnoughReports,
  insufficientStatisticsMessage,
  resolveStatisticsThresholds,
  severityFor,
  SEVERITY_SPECS,
} from "../lib/dashboard";
import { FreshnessBadge } from "../components/FreshnessBadge";
import ChartEmptyState from "../components/states/ChartEmptyState";
import { SkeletonCard, SkeletonText, SkeletonHeading } from "../components/Skeleton";
import { CheckpointHistory } from "../components/CheckpointHistory";
import { REPORT_ACTION_ID, useReportSheet } from "../contexts/ReportSheetContext";

interface CheckpointView {
  id: string;
  code: string;
  name: string;
  terminal: string | null;
  latestWaitTimeMinutes: number | null;
  latestReportedAt: string | null;
  source: string | null;
}

interface AirportData {
  id: string;
  code: string;
  name: string;
  city: string;
  state: string | null;
  country: string;
  checkpoints: CheckpointView[];
}

interface SseUpdate {
  checkpointId: string;
  minutes: number;
  source: string;
  reportedAt: string;
}

interface ForecastBestHour {
  hour: number;
  forecastFor: string;
  predictedMinutes: number;
}

interface CheckpointForecast {
  checkpointId: string;
  code: string;
  name: string;
  terminal: string | null;
  timezone: string;
  sampleCount: number;
  thresholds?: StatisticsThresholds;
  overallAverageMinutes: number | null;
  currentConsensusMinutes: number | null;
  liveConsensusMinutes: number | null;
  predictions: unknown[];
  bestHours: ForecastBestHour[];
}

interface AirportForecastsData {
  airportCode: string;
  airportName: string;
  timezone: string;
  historyDays: number;
  horizon: number;
  forecasts: CheckpointForecast[];
}

// Airport-local hour number (0-23) -> "2 PM" style label. Uses the API's
// airport-local hour directly so the chip is correct regardless of the
// viewer's own timezone.
function formatBestHour(hour: number) {
  const h12 = hour % 12 === 0 ? 12 : hour % 12;
  return `${h12} ${hour < 12 ? "AM" : "PM"}`;
}

// Per-checkpoint "best time today" chip. Enhances the card but must never
// break it: loading -> skeleton, no data / fetch error -> an honest line that
// says which of the two it is (TIR-2150: the chip used to vanish silently).
function BestTimeChip({
  best,
  loading,
  failed,
  sampleCount,
  minimumSampleCount,
}: {
  best: ForecastBestHour | undefined;
  loading: boolean;
  failed: boolean;
  sampleCount?: number;
  minimumSampleCount: number;
}) {
  if (loading) {
    return <div className="mt-1 h-4 w-24 rounded-full bg-gray-200 animate-pulse" aria-hidden="true" data-testid="best-time-skeleton" />;
  }
  if (best) {
    return (
      <span
        className="mt-1 inline-flex items-center gap-1 text-xs bg-blue-50 text-blue-700 px-2 py-0.5 rounded-full"
        data-testid="best-time-chip"
        title="Quietest upcoming hour today, from crowd reports"
      >
        Best ~{formatBestHour(best.hour)} · {best.predictedMinutes} min
      </span>
    );
  }
  return (
    <ChartEmptyState
      variant="compact"
      testId="forecast-empty-state"
      headline={failed ? "Forecast unavailable" : "No forecast yet"}
      description={
        failed
          ? "We could not load the forecast for this checkpoint. The reported wait times above are still current."
          : typeof sampleCount === "number"
            ? `${insufficientStatisticsMessage(sampleCount, minimumSampleCount)}. Reporting the wait you saw is what fills it in.`
            : `Forecasts need at least ${minimumSampleCount} reports from past weeks. Reporting the wait you saw is what fills it in.`
      }
    />
  );
}

// rev-5 display conventions (TIR-1431 A-2): the wait value carries the
// severity band shade (-800 shades, all >= 4.5:1), the chip carries the same
// severity as text (color is never the only signal), and readings older than
// 3h are de-emphasized plus badged "Stale" - never hidden, never presented
// as live.
function SeverityWait({ minutes, reportedAt, source }: { minutes: number | null; reportedAt: string | null; source?: string | null }) {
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
        <FreshnessBadge state={freshness} testId="airport-checkpoint-freshness-badge" />
      </div>
    );
  }

  return (
    <div className="text-right">
      <p
        data-testid="airport-checkpoint-wait"
        className={`text-2xl ${stale ? "font-medium text-slate-600" : `font-bold ${spec.valueClass}`}`}
      >
        {formatMinutes(minutes)}
      </p>
      <p className="mt-1 flex flex-wrap items-center justify-end gap-1.5">
        <span
          data-testid={`airport-checkpoint-severity-${severity}`}
          className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-semibold ${spec.chipClass}`}
        >
          <span aria-hidden="true" className={`h-2 w-2 rounded-full ${spec.badgeClass}`} />
          {spec.label}
        </span>
        <FreshnessBadge state={freshness} testId="airport-checkpoint-freshness-badge" />
      </p>
      <p className="text-xs text-slate-600">
        {observed} · {age} · {source || "unknown"}
      </p>
    </div>
  );
}

export default function Airport() {
  const { code } = useParams<{ code: string }>();
  const { data, loading, error, refetch } = useApi<AirportData>(
    code ? `/api/airports/${code.toUpperCase()}` : null,
    [code]
  );
  const { openReportSheet, setReportedHandler } = useReportSheet();
  const { isOnline, pendingCount, syncQueue } = useOfflineQueue();

  // Per-checkpoint pattern forecast (best time today) in one batch call
  const {
    data: forecastsData,
    loading: forecastsLoading,
    error: forecastsError,
    refetch: forecastsRefetch,
  } = useApi<AirportForecastsData>(
    code ? `/api/airports/${code.toUpperCase()}/forecasts` : null,
    [code]
  );

  // Map checkpointId -> best hour, guarded so a malformed response can never
  // crash the checkpoint cards.
  const bestByCheckpoint = new Map<string, ForecastBestHour>();
  // Map checkpointId -> forecast sample size, so the empty state can say how
  // many reports the checkpoint actually has (TIR-2150).
  const sampleCountByCheckpoint = new Map<string, number>();
  const thresholdByCheckpoint = new Map<string, number>();
  if (!forecastsError && Array.isArray(forecastsData?.forecasts)) {
    for (const f of forecastsData.forecasts) {
      const thresholds = resolveStatisticsThresholds(f?.thresholds);
      if (
        f?.checkpointId &&
        typeof f.sampleCount === "number" &&
        hasEnoughReports(f.sampleCount, thresholds.patterns) &&
        Array.isArray(f.bestHours) &&
        f.bestHours.length > 0
      ) {
        bestByCheckpoint.set(f.checkpointId, f.bestHours[0]);
      }
      if (f?.checkpointId && typeof f.sampleCount === "number") {
        sampleCountByCheckpoint.set(f.checkpointId, f.sampleCount);
        thresholdByCheckpoint.set(f.checkpointId, thresholds.patterns);
      }
    }
  }

  // SSE for real-time updates on this airport's checkpoints
  const { data: sseData, status: sseStatus, isPolling } =
    useSse<SseUpdate>(
      code ? `/api/checkpoints/airport/${code.toUpperCase()}/live` : null,
      {
        pollUrl: code ? `/api/checkpoints/airport/${code.toUpperCase()}` : null,
        pollInterval: 30000,
        pollParser: () => ({ checkpointId: "", minutes: Date.now(), source: "poll", reportedAt: new Date().toISOString() }),
      }
    );

  useEffect(() => {
    if (sseData?.source === "poll") {
      refetch();
      forecastsRefetch();
    } else if (
      sseData?.checkpointId &&
      data?.checkpoints.some((cp) => cp.id === sseData.checkpointId)
    ) {
      refetch();
      forecastsRefetch();
    }
  }, [sseData, data, refetch, forecastsRefetch]);

  // Submit a queued report to the API
  const submitReport = useCallback(async ({ checkpointId, minutes, source, reportType, reportedAt }: { checkpointId: string; minutes: number; source: string; reportType?: string; reportedAt: string }): Promise<boolean> => {
    try {
      const res = await fetch(apiUrl(`/api/checkpoints/${checkpointId}/wait-times`), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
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

  // Refresh this airport after a report is submitted from the shared sheet
  useEffect(() => {
    setReportedHandler(() => {
      refetch();
      forecastsRefetch();
    });
  }, [refetch, forecastsRefetch, setReportedHandler]);

  if (loading) return (
    <div>
      <div className="mb-6 space-y-2">
        <SkeletonHeading className="w-64" />
        <SkeletonText className="w-48" />
      </div>
      <div className="space-y-3">
        {[...Array(3)].map((_, i) => <SkeletonCard key={i} />)}
      </div>
    </div>
  );
  if (error) return <div className="text-center py-8 text-red-600">Failed to load airport data.</div>;
  if (!data) return <div className="text-center py-8">Airport not found.</div>;

  return (
    <div>
      <div className="mb-6">
        <div className="flex items-center justify-between">
          <h2 className="text-2xl font-bold">{data.name}</h2>
          <div className="flex items-center gap-2">
            {sseStatus === "open" && !isPolling && (
              <span className="text-xs bg-green-100 text-green-800 px-2 py-1 rounded flex items-center gap-1">
                <span className="w-2 h-2 rounded-full bg-green-500 animate-pulse inline-block" /> Live
              </span>
            )}
            {sseStatus === "connecting" && (
              <span className="text-xs bg-yellow-100 text-yellow-800 px-2 py-1 rounded">Connecting…</span>
            )}
            {sseStatus === "error" && !isPolling && (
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
              <span className="text-xs bg-blue-100 text-blue-800 px-2 py-1 rounded">
                {pendingCount} pending
              </span>
            )}
          </div>
        </div>
        <p className="text-slate-600">
          {data.city}, {data.state} — {data.country}
        </p>
        <button
          type="button"
          id={REPORT_ACTION_ID}
          data-testid={REPORT_ACTION_ID}
          onClick={() => openReportSheet(data.code)}
          className="mt-2 inline-flex min-h-11 items-center rounded-xl bg-brand px-3 text-sm font-semibold text-white hover:bg-brandDark transition focus:outline-none focus:ring-2 focus:ring-white"
        >
          Report a wait time
        </button>
      </div>
      <h3 className="text-lg font-semibold mb-3">Checkpoints</h3>
      <div className="space-y-3">
        {data.checkpoints.map((cp) => (
          <div key={cp.id} className="bg-white rounded-lg shadow p-4">
            <div className="flex items-center justify-between gap-3">
            <div className="flex-1">
              <p className="font-semibold text-slate-900">{cp.name}</p>
              <p className="text-sm text-slate-600">Terminal {cp.terminal || "N/A"}</p>
              <BestTimeChip
                best={bestByCheckpoint.get(cp.id)}
                loading={forecastsLoading}
                failed={Boolean(forecastsError)}
                sampleCount={sampleCountByCheckpoint.get(cp.id)}
                minimumSampleCount={
                  thresholdByCheckpoint.get(cp.id) ?? resolveStatisticsThresholds().patterns
                }
              />
            </div>
            <div className="flex items-center gap-3">
              <Link
                to={`/checkpoint/${cp.id}`}
                className="inline-flex min-h-11 items-center rounded-lg text-sm font-semibold text-brand-700 hover:underline focus:outline-none focus:ring-2 focus:ring-brand-500"
                aria-label={`View details for ${cp.name}`}
              >
                Details →
              </Link>
              <SeverityWait
                minutes={cp.latestWaitTimeMinutes}
                reportedAt={cp.latestReportedAt}
                source={cp.source}
              />
              <a
                href={`#${REPORT_ACTION_ID}`}
                className="inline-flex min-h-11 items-center rounded-xl bg-brand px-3 text-sm font-semibold text-white hover:bg-brandDark transition focus:outline-none focus:ring-2 focus:ring-white"
                aria-label={`Report wait time for ${cp.name}`}
              >
                Report
              </a>
            </div>
            </div>
            {/* TIR-2128 M4 parity: per-checkpoint 4-hour history expander */}
            <CheckpointHistory
              checkpointId={cp.id}
              reportActionHref={`#${REPORT_ACTION_ID}`}
            />
          </div>
        ))}
      </div>
      <Link to="/" className="inline-flex min-h-11 items-center rounded-lg text-sm font-semibold text-brand-700 mt-4 hover:underline focus:outline-none focus:ring-2 focus:ring-brand-500">
        ← Back to live times
      </Link>
    </div>
  );
}
