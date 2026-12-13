import ChartEmptyState from './states/ChartEmptyState'

type ChartType = 'line' | 'bar' | 'pie' | 'stat'

interface DataVisualizationProps {
  type?: ChartType
  data: Array<Record<string, string | number | boolean>>
  _options?: Record<string, unknown>
  width?: string | number
  height?: string | number
  showLabels?: boolean
  _showLegend?: boolean
}

export function DataVisualization({
  type = 'line',
  data,
  _options,
  width = '100%',
  height = 200,
  showLabels = true,
  _showLegend,
}: DataVisualizationProps) {
  void _options
  void _showLegend
  if (!data || data.length === 0) {
    // TIR-2150: an empty chart used to be a skeleton that pulsed forever -
    // a blank container that looks like a chart loading and never does.
    // The empty state says what is missing and how it fills in.
    return (
      <ChartEmptyState
        headline="No chart data yet"
        description="This chart fills in once there are wait-time reports to plot."
      />
    )
  }

  switch (type) {
    case 'stat': {
      const latest = data[data.length - 1]
      return (
        <div
          className="w-full h-full flex flex-col items-center justify-center gap-2"
          style={{ width: typeof width === 'number' ? `${width}px` : width, height: typeof height === 'number' ? `${height}px` : height }}
        >
          <div className="text-3xl font-bold tabular-nums text-brand-600">
            {latest.value ?? latest.minutes ?? latest.label ?? latest}
          </div>
          {showLabels && (
            <p className="text-sm text-gray-600 dark:text-gray-300">{latest.label ?? 'Value'}</p>
          )}
        </div>
      )
    }
    case 'bar':
    case 'line':
    case 'pie':
    default:
      return (
        <div
          className="w-full h-full relative"
          style={{ width: typeof width === 'number' ? `${width}px` : width, height: typeof height === 'number' ? `${height}px` : height }}
        >
          {/* TIR-2150: the placeholder used to pulse forever, even with data
              in hand - a chart that looks like it is still loading and never
              finishes. With data present the values are shown instead, so the
              surface is never a permanent fake loading state. */}
          <p className="mt-2 text-xs text-gray-500 dark:text-gray-400 text-center">
            {type} chart visualization
          </p>
          <ul className="mx-auto mt-1 max-w-xs space-y-0.5 px-4 text-xs text-gray-700 dark:text-gray-300">
            {data.map((row, i) => (
              <li key={i} className="flex justify-between gap-2">
                <span className="truncate">{String(row.label ?? row.name ?? i + 1)}</span>
                <span className="font-semibold tabular-nums">
                  {String(row.value ?? row.minutes ?? row.y ?? '')}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )
  }
}
