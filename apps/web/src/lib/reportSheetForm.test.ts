import { describe, expect, it } from 'vitest'
import {
  freshReportSheetFormState,
  shouldResetReportSheetForm,
} from './reportSheetForm'
import reportSheetSource from '../components/ReportSheet.tsx?raw'

describe('freshReportSheetFormState', () => {
  it('starts with no wait time selected and an empty custom field', () => {
    const state = freshReportSheetFormState()
    // TIR-2019 / TIR-2017: no preselected wait value. A sheet that opens on
    // a default reports a queue the traveler never measured.
    expect(state.minutes).toBeNull()
    expect(state.customMinutes).toBe('')
    expect(state.pickedAirport).toBe('')
    expect(state.pickedCheckpoint).toBe('')
  })

  it('carries no leftover error, submission or rate-limit state', () => {
    const state = freshReportSheetFormState()
    expect(state.customError).toBeNull()
    expect(state.error).toBeNull()
    expect(state.submitted).toBe(false)
    expect(state.submitting).toBe(false)
    expect(state.rateLimitUntil).toBeNull()
  })

  it('returns a new object every time so callers cannot share state', () => {
    expect(freshReportSheetFormState()).not.toBe(freshReportSheetFormState())
  })
})

describe('shouldResetReportSheetForm', () => {
  it('resets when the sheet opens from closed', () => {
    expect(shouldResetReportSheetForm(true, false)).toBe(true)
  })

  it('does not reset while the sheet stays open across re-renders', () => {
    expect(shouldResetReportSheetForm(true, true)).toBe(false)
  })

  it('does not reset while the sheet stays closed', () => {
    expect(shouldResetReportSheetForm(false, false)).toBe(false)
    expect(shouldResetReportSheetForm(false, true)).toBe(false)
  })
})

// TIR-2019 / TIR-2017: the deploy tree must not preselect a wait value.
// apps/web has no DOM test environment (the unit suite runs in `node`), so
// the contract is pinned against the shipped source the same way the other
// deploy-tree tripwires are (ctaContrast, focusRing).
describe('report sheet wait-time selection (TIR-2019 / TIR-2017)', () => {
  it('holds no wait value until the traveler picks one', () => {
    expect(reportSheetSource).toContain('useState<number | null>(null)')
    expect(reportSheetSource).not.toMatch(/useState<number>\(\s*\d+\s*\)/)
  })

  it('blocks the submit until a wait time is chosen', () => {
    expect(reportSheetSource).toContain('activeMinutes !== null')
  })

  it('names the missing wait time on the disabled submit', () => {
    expect(reportSheetSource).toContain('Pick a wait time')
  })
})
