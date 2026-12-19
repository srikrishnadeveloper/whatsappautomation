/**
 * User-controlled pagination must be clamped before it reaches the database:
 * NaN degrades to the default, negatives are meaningless, and an unbounded
 * limit is a whole-table read per request — an amplification vector on an
 * authenticated endpoint. Shared by every store that accepts query-derived
 * limit/offset.
 */
export function clampPagination(
  rawLimitInput: unknown,
  rawOffsetInput: unknown,
  defaultLimit = 50,
  maxLimit = 500,
): { limit: number; offset: number } {
  const rawLimit = Number(rawLimitInput);
  const limit = Number.isFinite(rawLimit) && rawLimit > 0 ? Math.min(Math.floor(rawLimit), maxLimit) : defaultLimit;
  const rawOffset = Number(rawOffsetInput);
  const offset = Number.isFinite(rawOffset) && rawOffset > 0 ? Math.floor(rawOffset) : 0;
  return { limit, offset };
}
