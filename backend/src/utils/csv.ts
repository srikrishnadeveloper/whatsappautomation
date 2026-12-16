/**
 * Escape a value as a CSV cell, guarding against spreadsheet formula injection.
 * Cells starting with = + - @ tab or carriage return are prefixed with a single
 * quote so Excel/Sheets treat them as text rather than executable formulas.
 */
export function csvCell(value: unknown): string {
  let text = value === null || value === undefined ? '' : String(value);
  if (/^[=+\-@\t\r]/.test(text)) {
    text = `'${text}`;
  }
  return `"${text.replace(/"/g, '""')}"`;
}
