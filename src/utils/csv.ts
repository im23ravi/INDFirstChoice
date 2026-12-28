/** Text that Excel would run as a formula, such as a customer who gives "=HYPERLINK(...)" as a name. */
const FORMULA_START = /^\s*[=+\-@]/;

/** One quoted CSV cell. A leading ' makes Excel show a formula as plain text. */
export function csvCell(value: unknown): string {
  const text = String(value ?? '');
  return `"${(FORMULA_START.test(text) ? `'${text}` : text).replace(/"/g, '""')}"`;
}

/** Undoes the ' of `csvCell` when an exported file is imported again. */
export const plainCell = (text: string) => (text.startsWith("'") && FORMULA_START.test(text.slice(1)) ? text.slice(1) : text);
