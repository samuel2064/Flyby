import { createContext, useContext, useCallback, useState, useMemo, ReactNode } from 'react'
import { ReportSheet } from '../components/ReportSheet'

export const REPORT_ACTION_ID = 'report-wait-time-action'

interface ReportSheetContextValue {
  open: boolean
  airportCode: string
  checkpoint: string | undefined
  openReportSheet: (airportCode: string, checkpoint?: string) => void
  closeReportSheet: () => void
  setReportedHandler: (handler: () => void) => void
}

const ReportSheetContext = createContext<ReportSheetContextValue>({
  open: false,
  airportCode: '',
  checkpoint: undefined,
  openReportSheet: () => {},
  closeReportSheet: () => {},
  setReportedHandler: () => {},
})

export function ReportSheetProvider({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false)
  const [airportCode, setAirportCode] = useState('')
  const [checkpoint, setCheckpoint] = useState<string | undefined>()
  // The handler starts as a no-op. The double arrow matters: React treats a
  // FUNCTION passed to useState as a lazy initializer and calls it, so
  // `useState(() => {})` stored `undefined` - the sheet's onReported() then
  // threw on every successful submission, the post-submit auto-close timer
  // was never scheduled, and the sheet stayed open over its own confirmation.
  const [reportedHandler, setReportedHandlerState] = useState<() => void>(() => () => {})

  const openReportSheet = useCallback((code: string, cp?: string) => {
    setAirportCode(code)
    setCheckpoint(cp)
    setOpen(true)
  }, [])

  const closeReportSheet = useCallback(() => setOpen(false), [])

  // Store the handler as state VALUE. Passing setReportedHandlerState directly
  // would make React treat the incoming handler as a state updater - it would
  // be invoked with the previous value and discarded (onReported ended up
  // undefined, so post-submit refresh never ran and the sheet's success
  // auto-close never fired).
  const setReportedHandler = useCallback(
    (handler: () => void) => setReportedHandlerState(() => handler),
    []
  )

  const value = useMemo(
    () => ({ open, airportCode, checkpoint, openReportSheet, closeReportSheet, setReportedHandler }),
    [open, airportCode, checkpoint, openReportSheet, closeReportSheet, setReportedHandler],
  )

  return (
    <ReportSheetContext.Provider value={value}>
      {children}
      <ReportSheet
        open={open}
        airportCode={airportCode}
        checkpoint={checkpoint}
        onClose={closeReportSheet}
        onReported={reportedHandler}
      />
    </ReportSheetContext.Provider>
  )
}

export function useReportSheet() {
  return useContext(ReportSheetContext)
}
