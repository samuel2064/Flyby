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
    // P1 Finding 10: an empty chart explains itself; it never renders a
    // pulsing skeleton that reads as "still loading" forever.
    return (
      <div
        role="status"
        className="w-full h-full flex items-center justify-center rounded border border-dashed border-slate-300 bg-slate-50 dark:border-slate-600 dark:bg-slate-800"
        style={{ width: typeof width === 'number' ? `${width}px` : width, height: typeof height === 'number' ? `${height}px` : height }}
      >
        <p className="px-4 text-center text-sm text-slate-600 dark:text-slate-300">
          No data yet — this chart fills in as data becomes available.
        </p>
      </div>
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
          <div className="absolute inset-0 flex items-center justify-center">
            <p className="text-sm text-slate-600 dark:text-slate-300">
              {type.charAt(0).toUpperCase() + type.slice(1)} chart coming soon.
            </p>
          </div>
        </div>
      )
  }
}
