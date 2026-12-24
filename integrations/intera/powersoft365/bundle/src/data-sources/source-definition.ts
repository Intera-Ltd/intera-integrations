import type { IQueryShape } from '@intera-integrations/shared';
import type { PowersoftObject } from '../powersoft365/client';
import type { ICompanyMetadata, IDateWindow, Powersoft365Reader } from '../powersoft365/reader';
import { SOURCE_SYSTEM } from '../constants';
import type {
  IDataSourceFieldDescriptor,
  IDataSourceGlobalProvision,
  IDataSourceParams,
  IFieldLookupDeclaration,
  Powersoft365Record,
} from '../types';

export interface IPowersoft365SourceDefinition {
  id: string;
  name: string;
  description: string;
  fields: IDataSourceFieldDescriptor[];
  providesGlobal?: IDataSourceGlobalProvision;
  load(
    reader: Powersoft365Reader,
    shape: IQueryShape,
    params: IDataSourceParams,
    readAtIso: string,
  ): Promise<Powersoft365Record[]>;
}

export const LOOKUP = {
  account: { datasource: 'ps_accounts', valueField: 'account_code_365', labelField: 'account_name' },
  bank: { datasource: 'ps_bank_accounts', valueField: 'bank_code_365', labelField: 'bank_name' },
  currency: { datasource: 'ps_currencies', valueField: 'currency_code_365', labelField: 'currency_name' },
  vat: { datasource: 'ps_tax_rates', valueField: 'vat_code_365', labelField: 'vat_name' },
  customer: { datasource: 'ps_customers', valueField: 'customer_code_365', labelField: 'display_name' },
  transactionType: {
    datasource: 'ps_accounting_transaction_types',
    valueField: 'transaction_type_code_365',
    labelField: 'transaction_type_name',
  },
} satisfies Record<string, IFieldLookupDeclaration>;

function field(
  name: string,
  type: IDataSourceFieldDescriptor['type'],
  label: string,
  options?: { identity?: boolean; lookup?: IFieldLookupDeclaration },
): IDataSourceFieldDescriptor {
  return {
    name,
    type,
    label,
    ...(options?.identity === true ? { identity: true } : {}),
    ...(options?.lookup !== undefined ? { lookup: options.lookup } : {}),
  };
}

export const text = (
  name: string,
  label: string,
  options?: { identity?: boolean; lookup?: IFieldLookupDeclaration },
): IDataSourceFieldDescriptor => field(name, 'string', label, options);

export const number = (name: string, label: string): IDataSourceFieldDescriptor =>
  field(name, 'number', label);

export const flag = (name: string, label: string): IDataSourceFieldDescriptor =>
  field(name, 'boolean', label);

export const date = (name: string, label: string): IDataSourceFieldDescriptor =>
  field(name, 'date', label);

export function systemFields(): IDataSourceFieldDescriptor[] {
  return [
    text('source_company_id', 'Source company ID'),
    text('source_system', 'Source system'),
    date('intera_read_at', 'Read at (UTC)'),
  ];
}

export function systemValues(meta: ICompanyMetadata, readAtIso: string): Powersoft365Record {
  return {
    source_company_id: meta.sourceCompanyId,
    source_system: SOURCE_SYSTEM,
    intera_read_at: readAtIso,
  };
}

/** Preserves string identifiers verbatim (including leading zeroes), trimming trailing whitespace. */
export function codeStr(value: unknown): string | null {
  if (typeof value === 'string') {
    const trimmed = value.trim();
    return trimmed.length > 0 ? trimmed : null;
  }
  if (typeof value === 'number' && Number.isFinite(value)) {
    return String(value);
  }
  return null;
}

export function str(value: unknown): string | null {
  if (typeof value === 'string') {
    const trimmed = value.trim();
    return trimmed.length > 0 ? trimmed : null;
  }
  if (typeof value === 'number' || typeof value === 'boolean') {
    return String(value);
  }
  return null;
}

export function num(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value;
  }
  if (typeof value === 'string' && value.trim().length > 0) {
    const parsed = Number(value.trim());
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

export function bool(value: unknown): boolean | null {
  if (typeof value === 'boolean') {
    return value;
  }
  if (typeof value === 'string') {
    const token = value.trim().toLowerCase();
    if (token === 'true' || token === 'yes' || token === 'y' || token === '1') return true;
    if (token === 'false' || token === 'no' || token === 'n' || token === '0') return false;
  }
  return null;
}

export function obj(value: unknown): PowersoftObject | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as PowersoftObject)
    : undefined;
}

export function activeStatus(active: boolean | null): 'active' | 'inactive' | null {
  if (active === true) return 'active';
  if (active === false) return 'inactive';
  return null;
}

/** Rounds decimal values cleanly to avoid binary floating-point artifacts. */
export function roundDecimal(value: number, decimals = 2): number {
  const factor = 10 ** decimals;
  return Math.round((value + Number.EPSILON) * factor) / factor;
}

const SENTINEL_DATE_PREFIXES = ['1899-12-30', '0001-01-01', '0000-00-00'];

/**
 * Normalizes Powersoft365 date/timestamp strings to ISO-8601 and turns empty
 * strings or Delphi/SQL zero sentinel dates (`1899-12-30`, `0001-01-01`) into `null`.
 */
export function psDate(value: unknown, options: { utc?: boolean } = {}): string | null {
  const raw = str(value);
  if (raw === null) {
    return null;
  }
  if (SENTINEL_DATE_PREFIXES.some((prefix) => raw.startsWith(prefix))) {
    return null;
  }
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) {
    return raw;
  }
  const spaceDateTime = /^(\d{4}-\d{2}-\d{2})\s+(\d{2}:\d{2}:\d{2}(?:\.\d+)?)$/.exec(raw);
  if (spaceDateTime !== null) {
    return options.utc
      ? `${spaceDateTime[1]}T${spaceDateTime[2]}Z`
      : `${spaceDateTime[1]}T${spaceDateTime[2]}`;
  }
  if (options.utc && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?$/.test(raw)) {
    return `${raw}Z`;
  }
  return raw;
}

function formatYmdUtc(epochMs: number): string {
  const d = new Date(epochMs);
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function parseParamBound(value: unknown): number | undefined {
  if (typeof value !== 'string' || value.trim().length === 0) {
    return undefined;
  }
  const parsed = Date.parse(value.trim());
  return Number.isNaN(parsed) ? undefined : parsed;
}

const ONE_DAY_MS = 86_400_000;

/**
 * Computes an inclusive `yyyy-mm-dd` pushdown window for date-filtered
 * Powersoft365 POST endpoints (`list_customer_receipts`, `list_sales`,
 * `list_loyalty_invoices`). Adds a 1-day margin on explicit bounds so
 * timezone differences never drop edge rows before in-memory evaluation.
 */
export function resolveDateWindow(
  shape: IQueryShape,
  params: IDataSourceParams,
  dateFields: readonly string[],
  historyDays: number,
  nowMs = Date.now(),
): IDateWindow {
  let lowerMs: number | undefined = parseParamBound(params.from);
  let upperMs: number | undefined = parseParamBound(params.to);

  for (const fieldName of dateFields) {
    const fieldLower = shape.lowerBound(fieldName);
    if (fieldLower !== undefined) {
      lowerMs = lowerMs === undefined ? fieldLower : Math.min(lowerMs, fieldLower);
    }
    const fieldUpper = shape.upperBound(fieldName);
    if (fieldUpper !== undefined) {
      upperMs = upperMs === undefined ? fieldUpper : Math.max(upperMs, fieldUpper);
    }
  }

  const effectiveUpper =
    upperMs !== undefined ? upperMs + ONE_DAY_MS : nowMs + ONE_DAY_MS;
  const lowerAnchor = upperMs !== undefined ? Math.min(upperMs, nowMs) : nowMs;
  const effectiveLower =
    lowerMs !== undefined ? lowerMs - ONE_DAY_MS : lowerAnchor - historyDays * ONE_DAY_MS;

  const clampedLower = Math.min(effectiveLower, effectiveUpper);
  return {
    fromDate: formatYmdUtc(clampedLower),
    toDate: formatYmdUtc(effectiveUpper),
  };
}
