// Resolve which checkpoint a report will be filed against.
// The report sheet stays mounted while it opens and closes, so a pick from a
// previously viewed airport must never leak into the current one: fall back
// to the first configured option whenever the stored pick is not valid.
export function effectiveCheckpointPick(picked: string, options: string[]): string {
  return options.includes(picked) ? picked : (options[0] ?? '')
}

// A report can only be filed against a non-blank checkpoint name. Guards
// both picker mode with no configured checkpoints and fixed-checkpoint mode
// receiving an empty string.
export function canSubmitReport(checkpoint: string): boolean {
  return checkpoint.trim().length > 0
}

// Resolve which airport a report will be filed against (TIR-1630). Fixed
// mode always reports against the airport the sheet was opened for. Picker
// mode (empty airport code, e.g. the dashboard header button) resolves to
// the traveler's pick, or the fallback default when nothing is picked yet -
// the selector itself shows the resolved airport, so the attribution stays
// visible and explicit before submit.
export function effectiveReportAirport(
  pickedAirport: string,
  airportCode: string,
  fallbackCode: string,
): string {
  if (airportCode.trim().length > 0) return airportCode
  return pickedAirport.trim().length > 0 ? pickedAirport : fallbackCode
}
