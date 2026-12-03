export const DEFAULT_PRESET_MINUTES = 15

export interface ReportSheetFormState {
  // Picker mode only: '' resolves to the fallback default airport, and must
  // reset with the rest of the form so a pick never leaks across opens.
  pickedAirport: string
  pickedCheckpoint: string
  minutes: number
  customMinutes: string
  customError: string | null
  submitting: boolean
  submitted: boolean
  error: string | null
  rateLimitUntil: number | null
}

export function freshReportSheetFormState(): ReportSheetFormState {
  return {
    pickedAirport: '',
    pickedCheckpoint: '',
    minutes: DEFAULT_PRESET_MINUTES,
    customMinutes: '',
    customError: null,
    submitting: false,
    submitted: false,
    error: null,
    rateLimitUntil: null,
  }
}

export function shouldResetReportSheetForm(open: boolean, wasOpen: boolean): boolean {
  return open && !wasOpen
}
