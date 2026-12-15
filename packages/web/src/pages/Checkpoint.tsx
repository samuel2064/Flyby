import { useState, useEffect, useMemo, useCallback } from "react";
import { useParams, Link, useNavigate } from "react-router-dom";
import {
  LineChart,
  Line,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
} from "recharts";
import { useApi } from "../hooks/useApi";
import { useSse } from "../hooks/useSse";
import { apiUrl } from "../lib/apiUrl";
import { useOfflineQueue } from "../hooks/useOfflineQueue";
import {
  formatAge,
  formatMinutes,
  formatObservationTime,
  freshnessState,
  isHistorical,
  insufficientStatisticsMessage,
  resolveStatisticsThresholds,
  severityFor,
  SEVERITY_SPECS,
} from "../lib/dashboard";
import { FreshnessBadge } from "../components/FreshnessBadge";
import { laneBadgeClass, laneLabel } from "../lib/lane";
import {
  SkeletonCard,
  SkeletonText,
  SkeletonHeading,
} from "../components/Skeleton";
import NotFoundState from "../components/states/NotFoundState";
import ChartEmptyState from "../components/states/ChartEmptyState";
import { REPORT_ACTION_ID, useReportSheet } from "../contexts/ReportSheetContext";
import type { StatisticsThresholds } from "../api/summary";

interface WaitTimeEntry {
  id: string;
  minutes: number;
  source: string;
  reportType: string;
  reportedAt: string;
}

interface HistoryPoint {
  // Contract check (GET /api/checkpoints/:id/history): buckets arrive keyed
  // by `time` (ISO); the page previously read `bucket`, which silently
  // produced "Invalid Date" axis ticks whenever history data existed.
  time: string;
  minutes: number;
  count: number;
}

interface HourPrediction {
  hour: number;
  forecastFor: string;
  predictedMinutes: number | null;
  confidence: number | null;
  sampleCount: number;
  source: "pattern" | "fallback" | "blended";
}

interface BestHour {
  hour: number;
  forecastFor: string;
  predictedMinutes: number;
}

interface PredictData {
  checkpointId: string;
  timezone: string;
  horizon: number;
  historyDays: number;
  sampleCount: number;
  thresholds?: StatisticsThresholds;
  overallAverageMinutes: number | null;
  currentConsensusMinutes: number | null;
  liveConsensusMinutes: number | null;
  predictions: HourPrediction[];
  bestHours: BestHour[];
}

interface CheckpointData {
  id: string;
  airportId: string;
  airportCode: string;
  airportName: string;
  code: string;
  name: string;
  terminal: string | null;
  latestWaitTimeMinutes: number | null;
  latestReportedAt: string | null;
  source: string | null;
  reportType: string | null;
  accuracy: number;
  estimatedWaitTimeMinutes: number | null;
  waitTimes: WaitTimeEntry[];
}

interface SseUpdate {
  minutes: number;
  source: string;
  reportedAt: string;
}

function formatTime(iso: string) {
  const d = new Date(iso);
  return d.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });
}

function formatDateTime(iso: string) {
  const d = new Date(iso);
  return d.toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export default function Checkpoint() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const [historyHours, setHistoryHours] = useState(6);
  const { isOnline, pendingCount, syncQueue } = useOfflineQueue();
  const { openReportSheet, setReportedHandler } = useReportSheet();

  const {
    data,
    loading,
    error,
    status,
    errorDetail,
    refetch,
  } = useApi<CheckpointData>(id ? `/api/checkpoints/${id}` : null, [id]);

  const {
    data: historyData,
    loading: historyLoading,
    error: historyError,
  } = useApi<HistoryPoint[]>(
    id ? `/api/checkpoints/${id}/history?hours=${historyHours}` : null,
    [id, historyHours]
  );

  const {
    data: predictData,
    loading: predictLoading,
    error: predictError,
    refetch: predictRefetch,
  } = useApi<PredictData>(id ? `/api/checkpoints/${id}/predict` : null, [id]);

  // TIR-2145 (P0 Finding 5): the alert CTA and its threshold lookup are
  // gone - push alerts are not deliverable in this release, so the page must
  // not promise one.

  // SSE for real-time updates on this specific checkpoint
  const { data: sseData, status: sseStatus, isPolling } = useSse<SseUpdate>(
    id ? `/api/checkpoints/${id}/stream` : null,
    {
      pollUrl: id ? `/api/checkpoints/${id}` : null,
      pollInterval: 30000,
      pollParser: () => ({ minutes: -1, source: "poll", reportedAt: new Date().toISOString() }),
    }
  );

  useEffect(() => {
    if (sseData?.minutes !== undefined) {
      refetch();
      predictRefetch();
    }
  }, [sseData, refetch, predictRefetch]);

  const chartData = useMemo(() => {
    if (!historyData || historyData.length === 0) return [];
    return historyData.map((point) => ({
      time: formatTime(point.time),
      minutes: point.minutes,
      count: point.count,
    }));
  }, [historyData]);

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

  // Refresh this checkpoint after a cross-view report is submitted.
  useEffect(() => {
    setReportedHandler(() => {
      refetch();
      predictRefetch();
    });
  }, [refetch, predictRefetch, setReportedHandler]);

  if (loading) {
    return (
      <div className="space-y-6">
        <SkeletonHeading className="w-64" />
        <SkeletonText className="w-48" />
        <SkeletonCard className="h-48" />
        <SkeletonCard className="h-64" />
        <SkeletonCard className="h-24" />
      </div>
    );
  }

  if (error) {
    // The API answers 404 for a checkpoint that does not exist and 400 for
    // an id that cannot be a checkpoint id. Both mean the link points at
    // nothing, so "Failed to load" plus a Retry would be a false promise -
    // the retry can never succeed. A 404 gets its own honest state with a
    // way forward.
    const notFound =
      status === 404 || (status === 400 && /invalid id|not found/i.test(errorDetail ?? ""));
    if (notFound) {
      return (
        <NotFoundState
          title="We couldn't find that checkpoint."
          description="It may have been removed, or the link may be wrong. Search for an airport to report a wait time."
          onSearchAgain={() => navigate('/search')}
          searchLabel="Search airports"
        />
      );
    }
    return (
      <div className="rounded-2xl border border-slate-200 bg-white p-6 text-center shadow-sm">
        <p className="text-sm font-semibold text-slate-900">Failed to load checkpoint data.</p>
        <button
          type="button"
          onClick={() => void refetch()}
          className="mt-4 inline-flex min-h-11 items-center justify-center rounded-xl border border-brand-500 bg-white px-4 text-sm font-semibold text-brand-700 transition hover:bg-brand-50 focus:outline-none focus:ring-2 focus:ring-brand-500"
        >
          Retry
        </button>
      </div>
    );
  }

  if (!data) {
    return (
      <div className="rounded-2xl border border-slate-200 bg-white p-6 text-center shadow-sm">
        <p className="text-sm font-semibold text-slate-900">Checkpoint not found.</p>
      </div>
    );
  }

  const hasWait = data.latestWaitTimeMinutes !== null;
  const latest = data.latestWaitTimeMinutes;
  const severity = severityFor(latest);
  const spec = SEVERITY_SPECS[severity];
  // Freshness (TIR-1962): a reading older than the 30-minute threshold is
  // crowd history, not live signal - de-emphasized with a badge, never
  // removed.
  const freshness = freshnessState(data.latestReportedAt, hasWait);
  const stale = hasWait && isHistorical(data.latestReportedAt);
  const age = formatAge(data.latestReportedAt);
  const observed = formatObservationTime(data.latestReportedAt);
  const bestHour = predictData?.bestHours?.[0];
  const forecastThresholds = resolveStatisticsThresholds(predictData?.thresholds);

  const statusBadge =
    sseStatus === "open" && !isPolling ? (
      <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-semibold text-emerald-800">
        <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse inline-block" /> {freshness === "live" ? "Live" : "Updates on"}
      </span>
    ) : sseStatus === "connecting" ? (
      <span className="inline-flex items-center rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-semibold text-amber-800">Connecting…</span>
    ) : sseStatus === "error" && !isPolling ? (
      <span className="inline-flex items-center rounded-full bg-red-100 px-2 py-0.5 text-[10px] font-semibold text-red-800">Live off</span>
    ) : isPolling ? (
      <span className="inline-flex items-center gap-1 rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-semibold text-slate-600">
        <span className="w-2 h-2 rounded-full bg-slate-400 inline-block" /> Polling
      </span>
    ) : null;

  return (
    <div data-testid="checkpoint-view" className="space-y-6">
      {/* Header: back, notify, report - every control min-h-11 + focus ring */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Link
          to={`/airports/${data.airportCode.toLowerCase()}`}
          aria-label={`Back to ${data.airportName}`}
          className="inline-flex min-h-11 min-w-[44px] items-center gap-1 text-sm font-semibold text-brand-700 hover:underline focus:outline-none focus:ring-2 focus:ring-brand-500 rounded-lg"
        >
          ← {data.airportCode}
        </Link>
        <div className="flex items-center gap-2">
          {isOnline ? null : (
            <span className="inline-flex items-center rounded-full bg-amber-100 px-2.5 py-0.5 text-xs font-semibold text-amber-800">
              Offline
            </span>
          )}
          {pendingCount > 0 && (
            <span className="inline-flex items-center rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-semibold text-slate-600">
              {pendingCount} pending
            </span>
          )}
          <button
            type="button"
            id={REPORT_ACTION_ID}
            data-testid={REPORT_ACTION_ID}
            onClick={() => openReportSheet(data.airportCode, data.name)}
            className="inline-flex min-h-11 items-center rounded-xl bg-brand px-4 text-sm font-semibold text-white transition hover:bg-brandDark focus:outline-none focus:ring-2 focus:ring-white"
          >
            Report a wait time
          </button>
        </div>
      </div>

      <div>
        <h1 className="text-2xl font-bold tracking-tight text-slate-900">{data.name}</h1>
        <p className="mt-1 flex flex-wrap items-center gap-2 text-xs text-slate-600">
          <span>
            {data.airportCode} · {data.airportName} — Terminal {data.terminal || "N/A"}
          </span>
          {/* Badge and age always ship together - a status dot without an age
              implies freshness the data may not have. */}
          {statusBadge && (
            <span className="flex items-center gap-1.5">
              {statusBadge}
              {data.latestReportedAt && <span>· {age}</span>}
            </span>
          )}
        </p>
      </div>

      {/* Traveler info hero: current wait as a crowd report (whole minutes,
          severity chip + text label, stale de-emphasis). */}
      <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
        <div className="text-center">
          <p
            data-testid="checkpoint-wait"
            className={`text-4xl font-bold ${stale ? "font-medium text-slate-600" : "text-slate-900"}`}
          >
            {formatMinutes(latest)}
          </p>
          <p className="mt-2 flex flex-wrap items-center justify-center gap-2">
            <span
              data-testid={`checkpoint-severity-${severity}`}
              className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-semibold ${spec.chipClass}`}
            >
              <span aria-hidden="true" className={`h-2 w-2 rounded-full ${spec.badgeClass}`} />
              {spec.label}
            </span>
            <FreshnessBadge state={freshness} testId="checkpoint-freshness-badge" />
            <span className="text-xs text-slate-600">
              {hasWait ? `${observed} · ${age}` : "No reports yet"}
            </span>
          </p>
        </div>

        {/* TIR-2145 (P0 Finding 5): push alerts are not deliverable in this
            release, so the alert CTA is gone - a promise the app cannot keep
            is worse than no CTA. The no-data variant still offers the real
            action: report the first wait time, through the page's single
            report button. */}
        <div className="mt-5 flex justify-center">
          {hasWait ? (
            <p className="text-sm text-slate-600 text-center" data-testid="alerts-unavailable-note">
              Push alerts are not available in this release.
            </p>
          ) : (
            <a
              href={`#${REPORT_ACTION_ID}`}
              className="inline-flex h-12 min-h-11 items-center justify-center gap-2 rounded-xl bg-brand px-5 text-sm font-semibold text-white transition hover:bg-brandDark focus:outline-none focus:ring-2 focus:ring-white"
            >
              Be the first to report
            </a>
          )}
        </div>

        {/* Internal metrics demoted below the traveler info (TIR-1431 B-1 #6):
            accuracy and source are secondary lines, not 3xl tiles. */}
        <p className="mt-4 text-center text-xs text-slate-600">
          Model estimate {formatMinutes(data.estimatedWaitTimeMinutes)} · Accuracy{" "}
          {data.accuracy}% · Source:{" "}
          <span className="capitalize">{data.source || "—"}</span>
        </p>
      </div>

      {/* History chart */}
      <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-lg font-semibold text-slate-900">Wait Time History</h3>
          <div className="flex gap-2">
            {[6, 12, 24].map((h) => (
              <button
                key={h}
                type="button"
                onClick={() => setHistoryHours(h)}
                aria-pressed={historyHours === h}
                className={`inline-flex min-h-11 min-w-[44px] items-center justify-center rounded-xl px-3 text-xs font-semibold transition focus:outline-none focus:ring-2 ${
                  historyHours === h
                    ? "bg-brand-500 text-white focus:ring-white"
                    : "bg-slate-100 text-slate-700 hover:bg-slate-200 focus:ring-brand-500"
                }`}
              >
                {h}h
              </button>
            ))}
          </div>
        </div>
        {historyLoading ? (
          /* TIR-2150: a loading chart says what it is loading. The skeleton
             alone read as a chart that would never arrive. */
          <div className="mt-4" role="status">
            <p className="text-xs text-slate-500">Loading history…</p>
            <SkeletonCard className="mt-2 h-64" />
          </div>
        ) : historyError ? (
          <p className="mt-4 text-sm text-red-600">Failed to load history.</p>
        ) : chartData.length === 0 ? (
          /* TIR-2150: an empty chart says why it is empty, for how long it
             stays empty, and what the traveler can do about it. */
          <div className="mt-4">
            <ChartEmptyState
              headline={`No observations in the last ${historyHours} hours yet`}
              description="History builds as travelers report the wait they saw."
              action={{ label: "Report a wait time", href: `#${REPORT_ACTION_ID}` }}
            />
          </div>
        ) : (
          <>
            <div className="mt-4">
              <ResponsiveContainer width="100%" height={250}>
                <LineChart data={chartData}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#cbd5e1" />
                  <XAxis dataKey="time" tick={{ fontSize: 12, fill: "#475569" }} />
                  <YAxis tick={{ fontSize: 12, fill: "#475569" }} />
                  <Tooltip
                    formatter={(value: unknown) => {
                      if (typeof value === 'number') return [`${value} min`, "Wait Time"];
                      return ["", "Wait Time"];
                    }}
                    labelFormatter={(label) => `Time: ${label}`}
                  />
                  <Line
                    type="monotone"
                    dataKey="minutes"
                    stroke="#0b72d9"
                    strokeWidth={2}
                    dot={{ fill: "#0b72d9" }}
                  />
                </LineChart>
              </ResponsiveContainer>
            </div>
            {/* Stale caption: the chart stays, but its age is stated so
                history is never presented as live. */}
            {stale && data.latestReportedAt && (
              <p data-testid="history-stale-caption" className="mt-2 text-xs text-slate-600">
                Crowd reports stopped {age} ({observed}) — showing history.
              </p>
            )}
          </>
        )}
      </div>

      {/* Forecast */}
      <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-lg font-semibold text-slate-900">Forecast</h3>
          <span className="text-xs text-slate-600">
            {predictData?.predictions?.some((p) => p.source === "blended")
              ? "Live-adjusted pattern forecast"
              : "Pattern-based prediction from recent reports"}
          </span>
        </div>
        {predictLoading ? (
          /* TIR-2150: the forecast is a chart surface too, so its loading
             state says what it is loading instead of showing a bare
             skeleton. */
          <div className="mt-4" role="status">
            <p className="text-xs text-slate-500">Loading forecast…</p>
            <SkeletonCard className="mt-2 h-24" />
          </div>
        ) : predictError ? (
          <p className="mt-4 text-sm text-red-600">Failed to load forecast.</p>
        ) : !predictData ||
          !Array.isArray(predictData.predictions) ||
          predictData.predictions.length === 0 ? (
          /* TIR-2150: the forecast is a chart too - it explains itself and
             points at the action that fills it. */
          <div className="mt-4">
            <ChartEmptyState
              headline="Not enough data to forecast yet"
              description={
                typeof predictData?.sampleCount === "number"
                  ? `${insufficientStatisticsMessage(predictData.sampleCount, forecastThresholds.patterns)}. Reports from past weeks power predictions.`
                  : `Reports from past weeks power predictions. At least ${forecastThresholds.patterns} reports are needed.`
              }
              action={{ label: "Report a wait time", href: `#${REPORT_ACTION_ID}` }}
            />
          </div>
        ) : (
          <>
            {bestHour && (
              <p className="mt-3 text-sm text-slate-700">
                Best time today: {formatTime(bestHour.forecastFor)} ({formatMinutes(bestHour.predictedMinutes)})
              </p>
            )}
            <div className="mt-3 flex gap-2 overflow-x-auto pb-2">
              {predictData.predictions.map((p) => {
                const isBest = predictData.bestHours.some(
                  (b) => b.forecastFor === p.forecastFor
                );
                const confidence = Math.round((p.confidence ?? 0) * 100);
                const pSeverity = severityFor(p.predictedMinutes);
                const pSpec = SEVERITY_SPECS[pSeverity];
                return (
                  <div
                    key={p.forecastFor}
                    className={`min-w-[84px] p-3 rounded-xl border text-center shrink-0 ${
                      isBest ? "border-emerald-500 bg-emerald-50" : "border-slate-200"
                    }`}
                  >
                    <p className="text-xs text-slate-600">{formatTime(p.forecastFor)}</p>
                    {p.source === "blended" && (
                      <p className="text-[10px] font-medium text-emerald-700">Live-adjusted</p>
                    )}
                    <p className="mt-1 text-xl font-bold text-slate-900">
                      {formatMinutes(p.predictedMinutes)}
                    </p>
                    <span
                      className={`mt-1 inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-[10px] font-semibold ${pSpec.chipClass}`}
                    >
                      <span aria-hidden="true" className={`h-1.5 w-1.5 rounded-full ${pSpec.badgeClass}`} />
                      {pSpec.label}
                    </span>
                    <div className="mt-2 h-1.5 w-full bg-slate-200 rounded-full overflow-hidden">
                      <div
                        className="h-full bg-brand rounded-full"
                        style={{ width: `${confidence}%` }}
                      />
                    </div>
                    <p className="text-[10px] text-slate-600 mt-1">
                      {isBest ? "Best time" : `${confidence}% confidence`}
                    </p>
                  </div>
                );
              })}
            </div>
          </>
        )}
      </div>

      {/* Recent reports */}
      <div className="rounded-2xl border border-slate-200 bg-white shadow-sm overflow-hidden">
        <h3 className="text-lg font-semibold text-slate-900 p-4 border-b border-slate-100">Recent Reports</h3>
        {data.waitTimes.length === 0 ? (
          <p className="p-4 text-sm text-slate-600">No reports yet.</p>
        ) : (
          <ul data-testid="recent-reports" className="divide-y divide-slate-100">
            {data.waitTimes.slice(0, 10).map((wt) => {
              const wtSpec = SEVERITY_SPECS[severityFor(wt.minutes)];
              const lane = laneLabel(wt.reportType);
              return (
                <li key={wt.id} className="flex flex-wrap items-center gap-2 p-3 text-sm">
                  <span
                    aria-hidden="true"
                    className={`h-2 w-2 rounded-full ${wtSpec.badgeClass}`}
                  />
                  <span className="font-semibold text-slate-900">{formatMinutes(wt.minutes)}</span>
                  {lane && (
                    <span className={`inline-flex items-center rounded-full px-2 py-0.5 text-[10px] font-semibold ${laneBadgeClass(wt.reportType)}`}>
                      {lane}
                    </span>
                  )}
                  <span className="text-xs text-slate-600">
                    {formatAge(wt.reportedAt)}
                    <span className="sr-only"> — reported {formatDateTime(wt.reportedAt)}</span>
                  </span>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </div>
  );
}