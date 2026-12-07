import { MULTI_VALUE_SEPARATOR } from '../constants';

/** Trimmed value, or null for a missing or blank one. */
export function blankToNull(value: string | undefined): string | null {
  const trimmed = value?.trim();
  return trimmed ? detachString(trimmed) : null;
}

/** Distinct non-blank values, in document order, or null for none. */
export function joinValues(values: Array<string | null | undefined>): string | null {
  const seen = new Set<string>();
  for (const value of values) {
    const trimmed = value?.trim();
    if (trimmed) {
      seen.add(trimmed);
    }
  }
  return seen.size > 0 ? detachString([...seen].join(MULTI_VALUE_SEPARATOR)) : null;
}

/**
 * Allocates an independent V8 string so substrings sliced out of a
 * multi-megabyte XML source cannot retain the entire XML buffer via
 * SlicedString parent pointers.
 */
export function detachString(value: string): string {
  return value.length === 0 ? '' : Buffer.from(value, 'utf8').toString('utf8');
}

/**
 * `DD/MM/YYYY` or `MM/DD/YYYY` (as `order` says) to `YYYY-MM-DD`; null for
 * anything else, rather than a date guessed from a malformed one.
 */
export function slashDateToIso(
  value: string | undefined,
  order: 'day-first' | 'month-first',
): string | null {
  const match = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(value?.trim() ?? '');
  if (match === null) {
    return null;
  }
  const [first, second, year] = [match[1], match[2], match[3]];
  const [day, month] = order === 'day-first' ? [first, second] : [second, first];
  const monthNumber = Number(month);
  const dayNumber = Number(day);
  if (monthNumber < 1 || monthNumber > 12 || dayNumber < 1 || dayNumber > 31) {
    return null;
  }
  return `${year}-${month.padStart(2, '0')}-${day.padStart(2, '0')}`;
}
