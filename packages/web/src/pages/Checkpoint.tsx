import { useState, useEffect, useMemo, useCallback } from "react";
import { useParams, Link } from "react-router-dom";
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
import NotifyToggle from "../components/NotifyToggle";
import { useReportSheet } from "../contexts/ReportSheetContext";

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

interface NotificationPrefs {
  thresholdMinutes: number;
}

// Matches ALERT_THRESHOLD_MINUTES on packages/api/src/notifications.ts; used
// only as the copy fallback while the live preference loads or when the
// traveler is anonymous (GET /api/notifications/preferences answers 401).
const DEFAULT_NOTIFY_THRESHOLD_MINUTES = 30;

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
  const [historyHours, setHistoryHours] = useState(6);
  const { isOnline, pendingCount, syncQueue } = useOfflineQueue();
  const { openReportSheet, setReportedHandler } = useReportSheet();

  const {
    data,
    loading,
    error,
    refetch,
  } = useApi<CheckpointData>(id ? `/api/checkpoints/${id}` : null, [id]);

  const {
    data: historyData,
    loading: historyLoading,
    error: historyError,
    refetch: historyRefetch,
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

  // Live global alert threshold for the hero CTA copy (TIR-1485 §3e: the
  // value in copy is the live preference value, default 30, direction
  // "above" only). Anonymous travelers get the default.
  const { data: notifyPrefs } = useApi<NotificationPrefs>(
    "/api/notifications/preferences",
    []
  );
  const notifyThreshold =
    notifyPrefs?.thresholdMinutes ?? DEFAULT_NOTIFY_THRESHOLD_MINUTES;

  // SSE for real-time updates on this specific checkpoint. P1 Finding 6
  // (duplicate polling): the stream itself has no REST fallback interval -
  // polling happens only in the status-gated effect below, so at most one
  // poller per page is ever active and none runs while SSE is live.
  const { data: sseData, status: sseStatus } = useSse<SseUpdate>(
    id ? `/api/checkpoints/${id}/stream` : null
  );
  const isPolling = sseStatus === "error" || sseStatus === "closed";

  useEffect(() => {
    if (sseStatus === "open" || sseStatus === "connecting") return;
    refetch();
    predictRefetch();
    const timer = setInterval(() => {
      refetch();
      predictRefetch();
    }, 30_000);
    return () => clearInterval(timer);
  }, [sseStatus, refetch, predictRefetch]);

  useEffect(() => {
    if (sseData && sseData.source !== "poll") {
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

  // P2 Finding 16 (chart readability): screen-reader summary of the chart so
  // the wait trend is perceivable without seeing the graphic.
  const chartSummary = useMemo(() => {
    if (chartData.length === 0) return "";
    const mins = chartData.map((p) => p.minutes);
    const min = Math.min(...mins);
    const max = Math.max(...mins);
    const last = chartData[chartData.length - 1].minutes;
    return `Wait time history for the last ${historyHours} hours: ranged from ${min} to ${max} minutes, latest ${last} minutes.`;
  }, [chartData, historyHours]);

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

  const statusBadge =
    sseStatus === "open" && !isPolling ? (
      <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-semibold text-emerald-800">
        <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse inline-block" /> Live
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
    <div data-testid="checkpoint-view" className="space-y-6 lg:grid lg:grid-cols-3 lg:gap-6 lg:space-y-0">
      {/* Header: back, notify, report - every control min-h-11 + focus ring */}
      {/* P2 Finding 13 (desktop layout): header and title span all columns;
          hero + history take 2 columns, forecast + reports form a sidebar */}
      <div className="flex flex-wrap items-center justify-between gap-2 lg:col-span-3">
        <Link
          to={`/airports/${data.airportCode.toLowerCase()}`}
          aria-label={`Back to ${data.airportName}`}
          className="inline-flex min-h-11 min-w-[44px] items-center gap-1 text-sm font-semibold text-brand-700 hover:underline focus:outline-none focus:ring-2 focus:ring-brand-500 rounded-lg"
        >
          ← {data.airportCode}
        </Link>
        <div className="flex items-center gap-2">
          <NotifyToggle airportId={data.airportId} airportCode={data.airportCode} />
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
            onClick={() => openReportSheet(data.airportCode)}
            className="inline-flex min-h-11 items-center rounded-xl bg-brand px-4 text-sm font-semibold text-white transition hover:bg-brandDark focus:outline-none focus:ring-2 focus:ring-white"
          >
            Report wait time
          </button>
        </div>
      </div>

      <div className="lg:col-span-3">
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
      <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm lg:col-span-2">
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

        {/* Alert CTA: copy states the live threshold and the "above" direction
            the shipped evaluator actually supports (TIR-1485 §3e). No-data
            variant flips to a first-report CTA. */}
        <div className="mt-5 flex justify-center">
          {hasWait ? (
            <Link
              to="/profile"
              className="inline-flex h-12 min-h-11 items-center justify-center gap-2 rounded-xl bg-brand px-5 text-sm font-semibold text-white transition hover:bg-brandDark focus:outline-none focus:ring-2 focus:ring-white"
            >
              Notify me when the wait exceeds {notifyThreshold} min
            </Link>
          ) : (
            <button
              type="button"
onClick={() => openReportSheet(data.airportCode)}
              className="inline-flex h-12 min-h-11 items-center justify-center gap-2 rounded-xl bg-brand px-5 text-sm font-semibold text-white transition hover:bg-brandDark focus:outline-none focus:ring-2 focus:ring-white"
            >
              Be the first to report
            </button>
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
      <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm lg:col-span-2">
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
          <SkeletonCard className="mt-4 h-64" />
        ) : historyError ? (
          <div data-testid="history-error-state" className="mt-4 rounded-xl border border-red-200 bg-red-50 p-4 text-center">
            <p className="text-sm font-semibold text-red-700">Could not load history right now.</p>
            <p className="mt-1 text-xs text-red-600">Your report still works — only the chart needs the network.</p>
            <button
              type="button"
              onClick={() => historyRefetch()}
              className="mt-3 inline-flex min-h-11 items-center justify-center rounded-xl border border-red-300 bg-white px-4 text-sm font-semibold text-red-700 transition hover:bg-red-100 focus:outline-none focus:ring-2 focus:ring-red-500"
            >
              Try again
            </button>
          </div>
        ) : chartData.length === 0 ? (
          // P1 Finding 10: an empty chart gets a useful explanation, not a
          // bare "no data" line — say why there is nothing to chart and give
          // the traveler the one action that fixes it.
          <div data-testid="history-empty-state" className="mt-4 rounded-xl border border-dashed border-slate-300 bg-slate-50 p-4 text-center">
            <p className="text-sm font-semibold text-slate-900">No reports in the last {historyHours} hours</p>
            <p className="mt-1 text-xs text-slate-600">
              Nobody has reported a wait at this checkpoint in this window, so there is no chart to show.
              A report takes about 10 seconds and is what keeps Flyby useful for everyone.
            </p>
            <button
              type="button"
              onClick={() => openReportSheet(data.airportCode, data.name)}
              className="mt-3 inline-flex min-h-11 items-center justify-center rounded-xl bg-brand-500 px-4 text-sm font-semibold text-white transition hover:bg-brand-600 focus:outline-none focus:ring-2 focus:ring-brand-500"
            >
              Report the wait at this checkpoint
            </button>
          </div>
        ) : (
          <>
            {/* P2 Finding 16: thicker line, larger dots, spaced ticks, unit
                label and high-contrast tooltip so the trend reads at a
                glance on mobile; role=img + aria-label for screen readers. */}
            <div className="mt-4" role="img" aria-label={chartSummary}>
              <ResponsiveContainer width="100%" height={250}>
                <LineChart data={chartData}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#cbd5e1" />
                  <XAxis dataKey="time" tick={{ fontSize: 12, fill: "#475569" }} minTickGap={28} />
                  <YAxis
                    tick={{ fontSize: 12, fill: "#475569" }}
                    width={48}
                    allowDecimals={false}
                    domain={[0, (dataMax: number) => Math.max(10, Math.ceil((dataMax * 1.15) / 5) * 5)]}
                    label={{ value: "min", angle: -90, position: "insideLeft", style: { fill: "#475569", fontSize: 12 } }}
                  />
                  <Tooltip
                    formatter={(value: unknown) => {
                      if (typeof value === 'number') return [`${value} min`, "Wait Time"];
                      return ["", "Wait Time"];
                    }}
                    labelFormatter={(label) => `Time: ${label}`}
                    contentStyle={{ backgroundColor: "#ffffff", border: "1px solid #cbd5e1", borderRadius: 8, color: "#0f172a", fontSize: 12 }}
                    labelStyle={{ color: "#0f172a", fontWeight: 600 }}
                  />
                  <Line
                    type="monotone"
                    dataKey="minutes"
                    stroke="#0b72d9"
                    strokeWidth={3}
                    dot={{ fill: "#0b72d9", r: 4 }}
                    activeDot={{ r: 6 }}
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

      {/* Sidebar on desktop (lg): forecast + recent reports */}
      <div className="space-y-6 lg:col-span-1">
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
          <SkeletonCard className="mt-4 h-24" />
        ) : predictError ? (
          <p className="mt-4 text-sm text-red-600">Failed to load forecast.</p>
        ) : !predictData ||
          !Array.isArray(predictData.predictions) ||
          predictData.predictions.length === 0 ? (
          <p className="mt-4 text-sm text-slate-600">
            Not enough data to forecast yet. Reports from past weeks power predictions.
          </p>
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
    </div>
  );
}