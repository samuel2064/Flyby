export interface WaitTime {
  airport: string
  checkpoint: string
  waitMinutes: number
  updatedAt: string
}

export interface WaitTimeUpdateEvent {
  type: 'connected' | 'wait-time-update'
  airport?: string
  checkpoint?: string
  waitMinutes?: number
  timestamp: string
}

export interface ReportSubmission {
  airport: string
  checkpoint: string
  waitMinutes: number
  reporter?: string
  // TIR-2017: idempotency key for this logical submission. Stable across
  // retries of the same submit (double-tap, timeout retry) so the API
  // replays the original report instead of creating a duplicate.
  clientReportId?: string
}

export interface ReportConfirmation {
  id: string
  airport: string
  checkpoint: string
  waitMinutes: number
  receivedAt: string
}

export type WaitLevel = 'low' | 'moderate' | 'high'

export function waitLevel(minutes: number): WaitLevel {
  if (minutes <= 15) return 'low'
  if (minutes <= 30) return 'moderate'
  return 'high'
}
