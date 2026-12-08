// Where a paid plan came from, as recorded on the RevenueCatPurchase ledger.
// Colours are fixed literals so SVG chart fills never depend on a CSS variable.
export const PLAN_PROVIDERS = [
  { key: 'apple', label: 'Apple', color: '#38bdf8' },
  { key: 'google', label: 'Google Play', color: '#34d399' },
  { key: 'admin', label: 'Admin grant', color: '#fbbf24' },
  { key: 'other', label: 'Other store', color: '#a78bfa' },
  { key: 'none', label: 'No paid plan', color: '#475569' },
];