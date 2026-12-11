import {
  LineChart,
  Line,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
} from "recharts";
import { useEffect, useMemo, useState } from 'react'
import { useApi } from "../hooks/useApi";
import { useOfflineQueue } from '../hooks/useOfflineQueue'
import { SkeletonCard, SkeletonHeading } from "../components/Skeleton";
import EmptyState from '../components/states/EmptyState'
import OfflineState from '../components/states/OfflineState'
import NetworkErrorState from '../components/states/NetworkErrorState'
import { useReportSheet } from '../contexts/ReportSheetContext';
import {
  formatAge,
  formatMinutes,
  formatObservationTime,
  freshnessState,
  isHistorical,
  severityFor,
  SEVERITY_SPECS,
} from '../lib/dashboard'
import { FreshnessBadge } from '../components/FreshnessBadge'

const STORAGE_KEY = 'flyby.selected-airport'

interface CheckpointMetric {
  id: string;
  name: string;
  code: string;
  terminal: string | null;
  airportCode: string;
  airportName: string;
  accuracy: number;
  estimatedWaitTimeMinutes: number | null;
  latestWaitTimeMinutes: number | null;
  latestReportedAt: string | null;
  source: string | null;
  totalReports: number;
}

interface DashboardData {
  summary: {
    totalCheckpoints: number;
    totalReports: number;
    avgAccuracy: number;
    generationSuccessRate: number;
    avgProcessingTime: number;
  };
  accuracyHistory: Array<{ hour: string; accuracy: number }>;
  checkpoints: CheckpointMetric[];
}

// Accuracy band text uses the -800 shades (7.09:1 - 8.31:1 on white). The
// previous green/yellow/red -600 measured 2.84:1 - 4.41:1 - below the 4.5:1
// floor for user-visible text.
function getAccuracyColor(accuracy: number) {
  if (accuracy >= 70) return "text-emerald-800";
  if (accuracy >= 40) return "text-amber-800";
  return "text-red-800";
}

export default function Dashboard() {
  const { isOnline, pendingCount } = useOfflineQueue()
  const { data, loading, error, refetch } = useApi<DashboardData>("/api/dashboard", []);
  const { openReportSheet, setReportedHandler } = useReportSheet()
  const [selectedAirport] = useState<string | null>(
    () => localStorage.getItem(STORAGE_KEY)
  )
  const [search, setSearch] = useState('')

  useEffect(() => {
    if (selectedAirport) localStorage.setItem(STORAGE_KEY, selectedAirport)
  }, [selectedAirport])

  // Refresh dashboard data after a cross-view report is submitted.
  useEffect(() => {
    setReportedHandler(refetch)
  }, [refetch, setReportedHandler])

  const checkpoints = useMemo(() => data?.checkpoints ?? [], [data])
  const filteredCheckpoints = useMemo(() => {
    const s = search.trim().toLowerCase()
    if (!s) return checkpoints
    return checkpoints.filter(
      (cp) =>
        cp.airportCode.toLowerCase().includes(s) ||
        cp.airportName.toLowerCase().includes(s) ||
        cp.name.toLowerCase().includes(s),
    )
  }, [checkpoints, search])

  if (!isOnline) {
    return (
      <OfflineState
        onRetry={refetch}
        queuedCount={pendingCount}
      />
    )
  }

  if (loading) return (
    <div className="space-y-8">
      <SkeletonHeading className="w-64" />
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
        {[...Array(4)].map((_, i) => <SkeletonCard key={i} className="h-24" />)}
      </div>
      <SkeletonCard className="h-64" />
      <SkeletonCard className="h-80" />
    </div>
  );

  if (error) {
    return (
      <NetworkErrorState
        onRetry={refetch}
        onReportAnyway={() => {
                  openReportSheet(selectedAirport ?? '')
                }}
      />
    )
  }
  if (!data) return <div className="text-center py-8">No dashboard data available.</div>;

  const { summary, accuracyHistory, checkpoints: allCheckpoints } = data;

  const checkpointBars = allCheckpoints
    .map((cp) => ({
      name: `${cp.airportCode} ${cp.code}`,
      accuracy: cp.accuracy,
      waitTime: cp.estimatedWaitTimeMinutes ?? 0,
    }))
    .sort((a, b) => b.accuracy - a.accuracy);

  const handleReport = () => {
      openReportSheet(selectedAirport ?? '')
    }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <div>
          <h2 className="text-2xl font-bold">Wait times</h2>
          <p className="mt-1 text-sm text-slate-500">
            Latest crowd-sourced security wait times by checkpoint.
          </p>
        </div>
        <button
          type="button"
          onClick={handleReport}
          aria-label="Report a wait time"
          className="inline-flex h-11 items-center justify-center gap-2 rounded-xl bg-brand-600 text-white px-4 py-2 text-sm font-semibold min-h-[44px] hover:bg-brand-700 focus:outline-none focus:ring-2 focus:ring-white focus:ring-offset-2"
        >
          Report wait time
        </button>
      </div>

      <div className="mt-4">
        <label htmlFor="dashboard-search" className="sr-only">
          Search checkpoints by airport or name
        </label>
        <input
          id="dashboard-search"
          type="search"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search checkpoints (e.g. JFK or Terminal)…"
          className="w-full rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-sm text-slate-900 shadow-sm placeholder:text-slate-500 focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-500 min-h-[44px]"
          data-testid="dashboard-search"
        />
      </div>

      {filteredCheckpoints.length === 0 && (
        <EmptyState
          illustration="no-data"
          headline="No checkpoints match"
          subhead="Try a different search term."
          primaryAction={{ label: 'Clear search', onClick: () => setSearch('') }}
          onPrimary={() => setSearch('')}
        />
      )}

      {/* Per-checkpoint wait times — primary traveler view */}
      <div className="bg-white rounded-lg shadow overflow-hidden">
        <h3 className="text-lg font-semibold p-4 border-b">Checkpoint wait times</h3>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="bg-gray-50 text-left">
                <th className="p-3 font-semibold text-gray-600">Airport</th>
                <th className="p-3 font-semibold text-gray-600">Checkpoint</th>
                <th className="p-3 font-semibold text-gray-600">Terminal</th>
                <th className="p-3 font-semibold text-gray-600 text-right">Wait</th>
                <th className="p-3 font-semibold text-gray-600 text-right">Reported</th>
                <th className="p-3 font-semibold text-gray-600 text-right">Reports</th>
                <th className="p-3 font-semibold text-gray-600 text-right sr-only">
                  Action
                </th>
              </tr>
            </thead>
            <tbody>
              {filteredCheckpoints.map((cp) => {
                const cpSeverity = severityFor(cp.latestWaitTimeMinutes)
                const cpSpec = SEVERITY_SPECS[cpSeverity]
                const cpHasWait = cp.latestWaitTimeMinutes !== null
                const cpStale = cpHasWait && isHistorical(cp.latestReportedAt)
                const cpFreshness = freshnessState(cp.latestReportedAt, cpHasWait)
                return (
                  <tr
                    key={cp.id}
                    className={`border-t transition ${cp.airportCode === selectedAirport ? 'bg-brand-50' : 'hover:bg-gray-50'}`}
                  >
                    <td className="p-3 font-medium">{cp.airportCode}</td>
                    <td className="p-3">{cp.name}</td>
                    <td className="p-3 text-slate-600">{cp.terminal || "—"}</td>
                    <td className="p-3 text-right">
                      {cpHasWait ? (
                        <>
                          <span
                            className={`font-semibold ${cpStale ? 'text-slate-600' : cpSpec.valueClass}`}
                          >
                            {formatMinutes(cp.latestWaitTimeMinutes)}
                          </span>
                          <span
                            className={`mt-1 ml-2 inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-[10px] font-semibold ${cpSpec.chipClass}`}
                          >
                            <span aria-hidden="true" className={`h-1.5 w-1.5 rounded-full ${cpSpec.badgeClass}`} />
                            {cpSpec.label}
                          </span>
                        </>
                      ) : (
                        <span className="text-slate-600">No reports yet</span>
                      )}
                    </td>
                    <td className="p-3 text-right text-xs text-slate-600">
                      {cpHasWait ? `${formatObservationTime(cp.latestReportedAt)} · ${formatAge(cp.latestReportedAt)}` : "—"}
                      <span className="ml-2 inline-flex align-middle">
                        <FreshnessBadge state={cpFreshness} />
                      </span>
                    </td>
                  <td className="p-3 text-right text-slate-600">{cp.totalReports}</td>
                  <td className="p-3 text-right">
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation()
                        openReportSheet(cp.airportCode)
                      }}
                      className="h-11 px-3 rounded-xl border border-slate-300 bg-white text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-brand-500 hover:bg-slate-50"
                    >
                      Report
                    </button>
                  </td>
                </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* Summary cards — internal metrics, demoted below traveler view */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
        <div className="bg-white rounded-lg shadow p-4">
          <p className="text-sm text-gray-500">Avg Accuracy</p>
          <p className={`text-3xl font-bold ${getAccuracyColor(summary.avgAccuracy)}`}>
            {summary.avgAccuracy}%
          </p>
        </div>
        <div className="bg-white rounded-lg shadow p-4">
          <p className="text-sm text-gray-500">Success Rate</p>
          <p className="text-3xl font-bold text-brand">{summary.generationSuccessRate}%</p>
        </div>
        <div className="bg-white rounded-lg shadow p-4">
          <p className="text-sm text-gray-500">Avg Processing</p>
          <p className="text-3xl font-bold text-gray-700">{summary.avgProcessingTime} min</p>
        </div>
        <div className="bg-white rounded-lg shadow p-4">
          <p className="text-sm text-gray-500">Total Reports</p>
          <p className="text-3xl font-bold text-gray-700">{summary.totalReports}</p>
        </div>
      </div>

      {/* Accuracy over time — internal metrics chart. P2 Finding 16:
          high-contrast ticks/grid, unit on the axis, thicker line; empty
          history gets an explanation instead of a fake flat zero line. */}
      <div className="bg-white rounded-lg shadow p-4">
        <h3 className="text-lg font-semibold mb-4">Accuracy Score Over Time</h3>
        {accuracyHistory.length === 0 ? (
          <p data-testid="accuracy-chart-empty" className="text-sm text-slate-600">
            No accuracy data yet — once reports come in and estimates are checked, this chart shows how accurate Flyby has been.
          </p>
        ) : (
          <div
            role="img"
            aria-label={`Accuracy history: ${accuracyHistory[0].accuracy}% at ${accuracyHistory[0].hour}, latest ${accuracyHistory[accuracyHistory.length - 1].accuracy}% at ${accuracyHistory[accuracyHistory.length - 1].hour}.`}
          >
            <ResponsiveContainer width="100%" height={250}>
              <LineChart data={accuracyHistory}>
                <CartesianGrid strokeDasharray="3 3" stroke="#cbd5e1" />
                <XAxis dataKey="hour" tick={{ fontSize: 12, fill: "#475569" }} minTickGap={28} />
                <YAxis domain={[0, 100]} tick={{ fontSize: 12, fill: "#475569" }} tickFormatter={(v: number) => `${v}%`} width={44} />
                <Tooltip
                  contentStyle={{ backgroundColor: "#ffffff", border: "1px solid #cbd5e1", borderRadius: 8, color: "#0f172a", fontSize: 12 }}
                  labelStyle={{ color: "#0f172a", fontWeight: 600 }}
                />
                <Line
                  type="monotone"
                  dataKey="accuracy"
                  stroke="#0b72d9"
                  strokeWidth={3}
                  dot={{ fill: "#0b72d9", r: 4 }}
                  activeDot={{ r: 6 }}
                />
              </LineChart>
            </ResponsiveContainer>
          </div>
        )}
      </div>

      {/* Processing time per checkpoint — internal metrics chart. P2 Finding
          16: readable angled labels, min unit, high-contrast tooltip; empty
          data gets an explanation instead of a zero-height "N/A" bar. */}
      <div className="bg-white rounded-lg shadow p-4">
        <h3 className="text-lg font-semibold mb-4">Processing Time per Checkpoint</h3>
        {checkpointBars.length === 0 ? (
          <p data-testid="checkpoint-chart-empty" className="text-sm text-slate-600">
            No checkpoint wait data yet — traveler reports will show up here.
          </p>
        ) : (
          <div
            role="img"
            aria-label={`Wait time per checkpoint: ${checkpointBars.map((b) => `${b.name} ${b.waitTime} minutes`).join(", ")}.`}
          >
            <ResponsiveContainer width="100%" height={300}>
              <BarChart data={checkpointBars}>
                <CartesianGrid strokeDasharray="3 3" stroke="#cbd5e1" />
                <XAxis dataKey="name" tick={{ fontSize: 12, fill: "#475569" }} angle={-20} textAnchor="end" height={60} minTickGap={16} />
                <YAxis tick={{ fontSize: 12, fill: "#475569" }} tickFormatter={(v: number) => `${v} min`} width={52} allowDecimals={false} />
                <Tooltip
                  formatter={(value: unknown) => (typeof value === "number" ? [`${value} min`, "Wait time"] : ["", "Wait time"])}
                  contentStyle={{ backgroundColor: "#ffffff", border: "1px solid #cbd5e1", borderRadius: 8, color: "#0f172a", fontSize: 12 }}
                  labelStyle={{ color: "#0f172a", fontWeight: 600 }}
                />
                <Bar dataKey="waitTime" fill="#0b72d9" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        )}
      </div>

    </div>
  );
}
