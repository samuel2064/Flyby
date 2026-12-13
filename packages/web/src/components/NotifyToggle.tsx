// NotifyToggle — notification preference toggle for an airport checkpoint.
import type { ReactNode } from 'react'

interface NotifyToggleProps {
  airportId: string
  airportCode: string
  enabled?: boolean
  onToggle?: (enabled: boolean) => void
  children?: ReactNode
}

export function NotifyToggle({
  airportId,
  airportCode,
  enabled = false,
  onToggle,
  children,
}: NotifyToggleProps) {
  return (
    <button
      type="button"
      className={`toggle ${enabled ? 'active' : ''}`}
      onClick={() => onToggle?.(!enabled)}
      aria-pressed={enabled}
      aria-label={`Notify for ${airportCode} (${airportId})`}
    >
      {children ?? 'Notify'}
    </button>
  )
}

export default NotifyToggle
