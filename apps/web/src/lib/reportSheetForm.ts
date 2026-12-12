export interface ReportSheetFormState {
  // Picker mode only: '' resolves to the fallback default airport, and must
  // reset with the rest of the form so a pick never leaks across opens.
  pickedAirport: string
  pickedCheckpoint: string
  // TIR-2019 / TIR-2017: null means no wait time has been picked yet. The
  // sheet never preselects a value - the traveler has to choose the wait they
  // stood, because a preselected default reports a queue they did not
  // measure.
  minutes: number | null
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
    minutes: null,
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
