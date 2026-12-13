// Focus ring tokens shared across all interactive components (TIR-1751).
// Consolidates 53 ring sites into two named tokens so a single change here
// updates every focus indicator.
//
// RING_ON_BRAND_FILL: white ring on brand-filled backgrounds (primary buttons).
// RING_ON_LIGHT_SURFACE: brand ring on light/white surfaces (secondary, outline).
//
// All tokens use focus-visible so rings only appear for keyboard navigation,
// never for mouse clicks — matching the production-validated pattern.

export const RING_ON_BRAND_FILL =
  'focus-visible:ring-2 focus-visible:ring-white focus-visible:outline-none';

export const RING_ON_LIGHT_SURFACE =
  'focus-visible:ring-2 focus-visible:ring-brand-500 focus-visible:outline-none';
