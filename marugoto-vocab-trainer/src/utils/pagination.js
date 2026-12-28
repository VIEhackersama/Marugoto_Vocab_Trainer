export function clampPage(value, totalPages) {
  const max = Math.max(1, Math.floor(Number(totalPages) || 1));
  if (value === null || value === undefined || String(value).trim() === '') return null;
  const num = Number(value);
  if (!Number.isFinite(num)) return null;
  const rounded = Math.trunc(num);
  if (rounded < 1) return 1;
  if (rounded > max) return max;
  return rounded;
}
