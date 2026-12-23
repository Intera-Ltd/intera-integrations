import {
  BASE_URL_CONFIG_FIELD,
  COMPANY_ID_CONFIG_FIELD,
  DEFAULT_BASE_URL,
  DEFAULT_HISTORY_DAYS,
  DEFAULT_MAX_PAGES,
  DEFAULT_PAGE_SIZE,
  DEFAULT_PAGINATION_TIMEOUT_SEC,
  HISTORY_DAYS_CONFIG_FIELD,
  MAX_HISTORY_DAYS,
  MAX_MAX_PAGES,
  MAX_PAGE_SIZE,
  MAX_PAGINATION_TIMEOUT_SEC,
  MAX_PAGES_CONFIG_FIELD,
  MIN_HISTORY_DAYS,
  MIN_MAX_PAGES,
  MIN_PAGE_SIZE,
  MIN_PAGINATION_TIMEOUT_SEC,
  PAGE_SIZE_CONFIG_FIELD,
  PAGINATION_TIMEOUT_SEC_CONFIG_FIELD,
  REQUEST_PASSWORD_CONFIG_FIELD,
  TOKEN_CONFIG_FIELD,
} from './constants';
import type { IDataSourceContext } from './types';

export interface IPowersoft365Config {
  token: string;
  baseUrl: string;
  companyId?: string;
  requestPassword365?: string;
  historyDays: number;
  maxPages: number;
  pageSize: number;
  paginationTimeoutMs: number;
}

const LOOPBACK_HOSTNAMES = new Set(['localhost', '127.0.0.1', '[::1]']);

function isLoopbackHostname(hostname: string): boolean {
  return LOOPBACK_HOSTNAMES.has(hostname.toLowerCase());
}

function hasAuthorityUserinfo(rawUrl: string, protocol: string): boolean {
  const rest = rawUrl.slice(protocol.length + 2);
  const boundary = rest.search(/[/?#]/);
  const authority = boundary < 0 ? rest : rest.slice(0, boundary);
  return authority.includes('@');
}

function readString(configJson: Record<string, unknown>, fieldName: string): string | undefined {
  const value = configJson[fieldName];
  if (typeof value === 'number' && Number.isFinite(value)) {
    return String(value);
  }
  return typeof value === 'string' && value.trim().length > 0 ? value.trim() : undefined;
}

function readInteger(
  configJson: Record<string, unknown>,
  fieldName: string,
  fallback: number,
  min: number,
  max: number,
): number {
  const raw = configJson[fieldName];
  if (raw === undefined || raw === null || raw === '') {
    return fallback;
  }
  const value = typeof raw === 'number' ? raw : Number(String(raw).trim());
  if (!Number.isInteger(value) || value < min || value > max) {
    throw new Error(`Config field "${fieldName}" must be a whole number from ${min} to ${max}`);
  }
  return value;
}

function readBaseUrl(configJson: Record<string, unknown>): string {
  const value = readString(configJson, BASE_URL_CONFIG_FIELD);
  if (value === undefined) {
    return DEFAULT_BASE_URL;
  }
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error(`Config field "${BASE_URL_CONFIG_FIELD}" is not a valid URL`);
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') {
    throw new Error(
      `Config field "${BASE_URL_CONFIG_FIELD}" must be an https URL (plain http is only allowed on loopback)`,
    );
  }
  if (url.protocol === 'http:' && !isLoopbackHostname(url.hostname)) {
    throw new Error(
      `Config field "${BASE_URL_CONFIG_FIELD}" must use https (plain http is only allowed for loopback hosts localhost, 127.0.0.1, [::1])`,
    );
  }
  if (url.username !== '' || url.password !== '' || hasAuthorityUserinfo(value, url.protocol)) {
    throw new Error(`Config field "${BASE_URL_CONFIG_FIELD}" must not contain userinfo credentials`);
  }
  if (url.search !== '' || value.includes('?')) {
    throw new Error(`Config field "${BASE_URL_CONFIG_FIELD}" must not contain query parameters`);
  }
  if (url.hash !== '' || value.includes('#')) {
    throw new Error(`Config field "${BASE_URL_CONFIG_FIELD}" must not contain a URL fragment`);
  }
  return url.toString().replace(/\/+$/, '');
}

/** Validates connection settings and returns normalized runtime configuration. */
export function parsePowersoft365Config(configJson: Record<string, unknown>): IPowersoft365Config {
  const token = readString(configJson, TOKEN_CONFIG_FIELD);
  if (token === undefined) {
    throw new Error(`Config field "${TOKEN_CONFIG_FIELD}" is required`);
  }

  return {
    token,
    baseUrl: readBaseUrl(configJson),
    companyId: readString(configJson, COMPANY_ID_CONFIG_FIELD),
    requestPassword365: readString(configJson, REQUEST_PASSWORD_CONFIG_FIELD),
    historyDays: readInteger(
      configJson,
      HISTORY_DAYS_CONFIG_FIELD,
      DEFAULT_HISTORY_DAYS,
      MIN_HISTORY_DAYS,
      MAX_HISTORY_DAYS,
    ),
    maxPages: readInteger(
      configJson,
      MAX_PAGES_CONFIG_FIELD,
      DEFAULT_MAX_PAGES,
      MIN_MAX_PAGES,
      MAX_MAX_PAGES,
    ),
    pageSize: readInteger(
      configJson,
      PAGE_SIZE_CONFIG_FIELD,
      DEFAULT_PAGE_SIZE,
      MIN_PAGE_SIZE,
      MAX_PAGE_SIZE,
    ),
    paginationTimeoutMs:
      readInteger(
        configJson,
        PAGINATION_TIMEOUT_SEC_CONFIG_FIELD,
        DEFAULT_PAGINATION_TIMEOUT_SEC,
        MIN_PAGINATION_TIMEOUT_SEC,
        MAX_PAGINATION_TIMEOUT_SEC,
      ) * 1_000,
  };
}

export function readPowersoft365Config(context: IDataSourceContext): IPowersoft365Config {
  if (context.config === undefined) {
    throw new Error('Integration instance config is required. Pass ?instanceId=<uuid> when calling this DataSource.');
  }
  return parsePowersoft365Config(context.config);
}
