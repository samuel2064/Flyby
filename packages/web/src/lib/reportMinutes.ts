// The custom wait-time field: parsing and the trust contract around it.
//
// The product promise is that the number in the field is the number that gets
// reported. A traveler who types an out-of-range value must never have a
// DIFFERENT number submitted behind their back - so an invalid custom value
// blocks the submit, and the submitted value is always the parsed field
// value, never a leftover preset.

export const CUSTOM_MINUTES_MIN = 1;
export const CUSTOM_MINUTES_MAX = 120;
export const CUSTOM_MINUTES_ERROR = `Enter 1–${CUSTOM_MINUTES_MAX} minutes`;

/**
 * Parse the custom wait-time field. Returns null for anything that is not a
 * whole number of minutes inside the allowed range (including an empty
 * field, a non-number, and an out-of-range number).
 */
export function parseCustomMinutes(value: string): number | null {
  const trimmed = (value ?? "").trim();
  if (trimmed === "") return null;
  const parsed = Number.parseInt(trimmed, 10);
  if (Number.isNaN(parsed)) return null;
  if (parsed < CUSTOM_MINUTES_MIN || parsed > CUSTOM_MINUTES_MAX) return null;
  return parsed;
}

/**
 * The wait time that will actually be reported.
 *
 * With the custom radio selected this is the parsed field value - null when
 * the field is invalid, which blocks the submit. With a preset selected it is
 * the preset. A null preset means the traveler has not picked one yet, so
 * nothing is reported until they do. There is no path that reports a number
 * the traveler did not choose.
 */
export function resolveReportedMinutes({
  isCustom,
  customMinutes,
  presetMinutes,
}: {
  isCustom: boolean;
  customMinutes: string;
  presetMinutes: number | null;
}): number | null {
  if (!isCustom) return presetMinutes;
  return parseCustomMinutes(customMinutes);
}
