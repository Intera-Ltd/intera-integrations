export const INTEGRATION_ID = 'intera-sanctions-integration';
export const INTEGRATION_NAME = 'SanctionsCheck';
export const INTEGRATION_VERSION = '1.4.1';

export const DIRECT_API_KIND = 'readonly_api' as const;
export const DATA_SOURCE_CAPABILITY = 'datasource';
export const DEFAULT_CACHE_TTL_SEC = 300;

/**
 * Optional override of the EU list's download address. Empty means
 * {@link EU_FSF_XML_URL}. It exists because the address carries a token the
 * Commission issued in 2017 and could one day replace — an instance edit is
 * then enough, rather than a plugin release.
 */
export const EU_LIST_URL_CONFIG_FIELD = 'eu_list_url';

/**
 * The EU Financial Sanctions Database's full export, XML schema 1.1. The token
 * is the public one the FSF page itself links to (base64 of "token-2017"); no
 * account is involved. The CSV export at the same place carries the same data
 * denormalized into one line per name × address × birth date × document, which
 * is why the XML is read instead.
 */
export const EU_FSF_XML_URL =
  'https://webgate.ec.europa.eu/fsd/fsf/public/files/xmlFullSanctionsList_1_1/content?token=dG9rZW4tMjAxNw';

export const EU_SANCTIONS_SOURCE_ID = 'eu_sanctions_list';
export const EU_SANCTIONS_SOURCE_NAME = 'EU sanctions list';
export const EU_SANCTIONS_SOURCE_DESCRIPTION =
  'EU Consolidated List of Financial Sanctions (European Commission, DG FISMA), ' +
  'one row per name variant of a listed person or organisation. Search by ' +
  '`name` or `name_normalized`; count subjects with countDistinct(entity_id). ' +
  'Downloaded once a day — `list_generated_at` says how current the list is.';

export const EU_SANCTIONS_IMO_SOURCE_ID = 'eu_sanctions_imo';
export const EU_SANCTIONS_IMO_SOURCE_NAME = 'EU sanctions list — IMO numbers';
export const EU_SANCTIONS_IMO_SOURCE_DESCRIPTION =
  'The IMO numbers of the EU Consolidated List of Financial Sanctions, one row ' +
  'per listed subject and IMO number, with the subject and its legal act. ' +
  'Match vessels or shipping companies by `imo`. The EU file carries IMO ' +
  'numbers only for a few dozen subjects, mostly shipping companies; vessels ' +
  'designated in the acts themselves are not part of it.';

/** Optional override of the OFAC SDN file's address; empty means {@link OFAC_SDN_XML_URL}. */
export const OFAC_LIST_URL_CONFIG_FIELD = 'ofac_list_url';

/**
 * OFAC's Specially Designated Nationals list from the Sanctions List Service,
 * the plain `SDN.XML` export (~30 MB). Public, no account.
 */
export const OFAC_SDN_XML_URL =
  'https://sanctionslistservice.ofac.treas.gov/api/PublicationPreview/exports/SDN.XML';

/** Optional override of the UK list's address; empty means {@link UK_SANCTIONS_LIST_XML_URL}. */
export const UK_LIST_URL_CONFIG_FIELD = 'uk_list_url';

/**
 * The UK Sanctions List, published by the FCDO, as XML (~22 MB). Public, no
 * account.
 */
export const UK_SANCTIONS_LIST_XML_URL =
  'https://sanctionslist.fcdo.gov.uk/docs/UK-Sanctions-List.xml';

export const SANCTIONED_VESSELS_SOURCE_ID = 'sanctioned_vessels';
export const SANCTIONED_VESSELS_SOURCE_NAME = 'Sanctioned vessels';
export const SANCTIONED_VESSELS_SOURCE_DESCRIPTION =
  'Ships designated on the OFAC SDN list and the UK Sanctions List, one row ' +
  'per IMO number per list: a ship on both lists is two rows with different ' +
  '`list_source`. Match a fleet by `imo` (7 digits, no "IMO" prefix). The EU ' +
  'ship list (Annex XLII to Regulation 833/2014) has no machine-readable ' +
  'export and is not included. Downloaded once a day — `list_generated_at` ' +
  'says how current each list is.';

/**
 * How long a downloaded list is served before it is fetched again. The spec
 * asks for a daily refresh; the Commission publishes whenever an act changes,
 * with no schedule to align to.
 */
export const LIST_REFRESH_INTERVAL_MS = 24 * 60 * 60 * 1000;

/**
 * After a failed refresh the previous copy keeps being served, and the next
 * attempt waits this long — so an outage on the Commission's side costs one
 * request per quarter hour, not one per dashboard widget.
 */
export const LIST_RETRY_INTERVAL_MS = 15 * 60 * 1000;

/**
 * A copy older than this is no longer served when a refresh fails: the query
 * fails instead. A sanctions check answered from a list a week out of date
 * looks exactly like a current one, which is the one outcome worse than an
 * error.
 */
export const LIST_MAX_STALE_MS = 7 * 24 * 60 * 60 * 1000;

/** The files are 22–30 MB and arrive in a few seconds; this is the ceiling. */
export const DOWNLOAD_TIMEOUT_MS = 120_000;

/**
 * `fetch` failures that mean the host name did not resolve: the download is
 * then retried over IPv4 only (see `downloadText`).
 */
export const DNS_FALLBACK_ERROR_CODES: ReadonlySet<string> = new Set(['EAI_AGAIN', 'ENOTFOUND']);

/** Redirects the IPv4-only download follows before giving up. */
export const MAX_DOWNLOAD_REDIRECTS = 5;

/** Maximum response size accepted when downloading a sanctions export (64 MiB). */
export const MAX_DOWNLOAD_BYTES = 64 * 1024 * 1024;

/** Maximum distinct list URLs retained in the in-process list cache. */
export const MAX_LIST_CACHE_ENTRIES = 16;

/** Separator of multi-valued text columns (birth dates, citizenships, …). */
export const MULTI_VALUE_SEPARATOR = '; ';
