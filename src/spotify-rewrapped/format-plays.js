const normalizedPlaysFormatter = new Intl.NumberFormat(undefined, {
  minimumFractionDigits: 1,
  maximumFractionDigits: 1,
});

export function formatNormalizedPlays(value) {
  return Number.isFinite(value) ? normalizedPlaysFormatter.format(value) : "—";
}
