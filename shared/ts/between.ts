import type {
  FilterCondition,
  FilterGroup,
  FilterNode,
  FilterValue,
} from './contract-types';

export interface IBetweenBounds {
  field: string;
  from: FilterValue;
  to: FilterValue;
}

const ISO_DATE_ONLY_LITERAL_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

/**
 * Compiles an inclusive `[from, to]` range into the canonical two-condition
 * `AND` group understood by every SQL, SOQL, REST, and in-memory query engine
 * without introducing a breaking wire operator.
 *
 * When `to` is a bare calendar date (`YYYY-MM-DD`, no time part), the upper
 * condition is emitted as `< nextCalendarDay(to)` (`[from, to + 1 day)`) so
 * timestamps later on `to` (`2026-12-07 14:30:00`) are included in both SQL
 * `DATETIME`/`TIMESTAMPTZ` and in-memory evaluation.
 */
export function buildBetweenFilter(bounds: IBetweenBounds): FilterGroup {
  const lower: FilterCondition = {
    type: 'condition',
    field: bounds.field,
    operator: '>=',
    value: bounds.from,
  };

  const upper: FilterCondition =
    typeof bounds.to === 'string' && isIsoDateOnlyLiteral(bounds.to)
      ? {
          type: 'condition',
          field: bounds.field,
          operator: '<',
          value: shiftIsoDateOnlyDays(bounds.to, 1),
        }
      : {
          type: 'condition',
          field: bounds.field,
          operator: '<=',
          value: bounds.to,
        };

  return {
    type: 'group',
    operator: 'AND',
    items: [lower, upper],
  };
}

export function matchBetweenFilter(
  node: FilterNode | undefined | null,
): IBetweenBounds | null {
  if (!node || node.type !== 'group' || node.operator !== 'AND') {
    return null;
  }
  if (node.items.length !== 2) {
    return null;
  }
  const [first, second] = node.items;
  if (first?.type !== 'condition' || second?.type !== 'condition') {
    return null;
  }
  if (first.field !== second.field) {
    return null;
  }
  if (
    first.operator !== '>=' ||
    first.value === undefined ||
    second.value === undefined ||
    Array.isArray(first.value) ||
    Array.isArray(second.value)
  ) {
    return null;
  }

  if (second.operator === '<=') {
    return {
      field: first.field,
      from: first.value,
      to: second.value,
    };
  }

  if (
    second.operator === '<' &&
    typeof second.value === 'string' &&
    isIsoDateOnlyLiteral(second.value) &&
    typeof first.value !== 'number' &&
    typeof first.value !== 'boolean'
  ) {
    return {
      field: first.field,
      from: first.value,
      to: shiftIsoDateOnlyDays(second.value, -1),
    };
  }

  return null;
}

export function isIsoDateOnlyLiteral(value: string): boolean {
  return parseIsoDateParts(value) !== null;
}

export function shiftIsoDateOnlyDays(
  isoDate: string,
  deltaDays: number,
): string {
  const parts = parseIsoDateParts(isoDate);
  if (!parts) {
    return isoDate;
  }
  const shifted = new Date(
    Date.UTC(parts.year, parts.month - 1, parts.day + deltaDays),
  );
  const y = String(shifted.getUTCFullYear()).padStart(4, '0');
  const m = String(shifted.getUTCMonth() + 1).padStart(2, '0');
  const d = String(shifted.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function parseIsoDateParts(
  value: string,
): { year: number; month: number; day: number } | null {
  const match = ISO_DATE_ONLY_LITERAL_RE.exec(value);
  if (!match) {
    return null;
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) {
    return null;
  }
  const check = new Date(Date.UTC(year, month - 1, day));
  if (
    check.getUTCFullYear() !== year ||
    check.getUTCMonth() !== month - 1 ||
    check.getUTCDate() !== day
  ) {
    return null;
  }
  return { year, month, day };
}
