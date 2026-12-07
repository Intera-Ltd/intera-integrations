import {
  DATA_SOURCE_CAPABILITY,
  DEFAULT_CACHE_TTL_SEC,
  DIRECT_API_KIND,
  EU_LIST_URL_CONFIG_FIELD,
  OFAC_LIST_URL_CONFIG_FIELD,
  UK_LIST_URL_CONFIG_FIELD,
  INTEGRATION_ID,
  INTEGRATION_NAME,
  INTEGRATION_VERSION,
} from './constants';
import type { IIntegrationManifest } from './types';

export const manifest: IIntegrationManifest = {
  id: INTEGRATION_ID,
  name: INTEGRATION_NAME,
  version: INTEGRATION_VERSION,
  requires: { core: '>=0.5.0' },
  compatibility: { integration_contract: 2 },
  kind: DIRECT_API_KIND,
  capabilities: [DATA_SOURCE_CAPABILITY],
  defaultCacheTtlSec: DEFAULT_CACHE_TTL_SEC,
  author: 'Intera',
  iconFile: 'assets/icon.svg',
  description:
    'Official sanctions lists as datasources, downloaded straight from the ' +
    'publisher once a day and searched locally — no per-name request leaves ' +
    'the host. The EU Consolidated List of Financial Sanctions, by name ' +
    'variant and by IMO number, and the ships of the OFAC SDN list and the ' +
    'UK Sanctions List.',
  types: ['core'],
  configSchema: [
    {
      name: EU_LIST_URL_CONFIG_FIELD,
      label:
        'EU list download address (leave empty for the official FSF XML export)',
      kind: 'string',
    },
    {
      name: OFAC_LIST_URL_CONFIG_FIELD,
      label: 'OFAC SDN list download address (leave empty for the official SDN.XML)',
      kind: 'string',
    },
    {
      name: UK_LIST_URL_CONFIG_FIELD,
      label: 'UK Sanctions List download address (leave empty for the official FCDO XML)',
      kind: 'string',
    },
  ],
};
