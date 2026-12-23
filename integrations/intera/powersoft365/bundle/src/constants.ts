export const INTEGRATION_ID = 'intera-powersoft365-integration';
export const INTEGRATION_NAME = 'Powersoft365';
export const INTEGRATION_VERSION = '1.0.0';
export const SOURCE_SYSTEM = 'powersoft365';

export const READONLY_API_KIND = 'readonly_api' as const;
export const DATA_SOURCE_CAPABILITY = 'datasource' as const;

export const DEFAULT_BASE_URL = 'https://api.powersoft365.com';

export const TOKEN_CONFIG_FIELD = 'token';
export const BASE_URL_CONFIG_FIELD = 'base_url';
export const COMPANY_ID_CONFIG_FIELD = 'company_id';
export const REQUEST_PASSWORD_CONFIG_FIELD = 'request_password_365';
export const HISTORY_DAYS_CONFIG_FIELD = 'history_days';
export const MAX_PAGES_CONFIG_FIELD = 'max_pages';
export const PAGE_SIZE_CONFIG_FIELD = 'page_size';
export const PAGINATION_TIMEOUT_SEC_CONFIG_FIELD = 'pagination_timeout_sec';

export const DEFAULT_CACHE_TTL_SEC = 60;
export const CACHE_TTL_MS = 60_000;
export const REFERENCE_CACHE_TTL_MS = 300_000;

export const MAX_RESPONSE_CACHE_ENTRIES = 500;
export const MAX_RESPONSE_CACHE_BYTES = 16 * 1024 * 1024;

export const DEFAULT_HISTORY_DAYS = 90;
export const MIN_HISTORY_DAYS = 1;
export const MAX_HISTORY_DAYS = 3_650;

export const DEFAULT_MAX_PAGES = 50;
export const MIN_MAX_PAGES = 1;
export const MAX_MAX_PAGES = 500;

export const DEFAULT_PAGE_SIZE = 100;
export const MIN_PAGE_SIZE = 10;
export const MAX_PAGE_SIZE = 500;
/** `POST /list_accounts` enforces a hard maximum of 100 rows per page. */
export const ACCOUNTS_MAX_PAGE_SIZE = 100;

export const DEFAULT_PAGINATION_TIMEOUT_SEC = 20;
export const MIN_PAGINATION_TIMEOUT_SEC = 5;
export const MAX_PAGINATION_TIMEOUT_SEC = 25;

export const SINGLE_REQUEST_TIMEOUT_MS = 10_000;
export const MAX_RETRIES = 2;
export const BASE_RETRY_DELAY_MS = 300;
export const MAX_PARALLEL_REQUESTS = 4;
