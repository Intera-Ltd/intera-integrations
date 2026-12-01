import {
  DATA_SOURCE_CAPABILITY,
  DEFAULT_CACHE_TTL_SEC,
  DIRECT_API_KIND,
  INTEGRATION_ID,
  INTEGRATION_NAME,
  INTEGRATION_VERSION,
  JQL_SCOPE_CONFIG_FIELD,
  OAUTH_CALLBACK_HANDLER_KEY,
  SERVICE_DESK_IDS_CONFIG_FIELD,
  SITE_URL_CONFIG_FIELD,
  WEBHOOK_CAPABILITY,
} from './constants';
import type { IIntegrationManifest } from './types';

export const manifest: IIntegrationManifest = {
  id: INTEGRATION_ID,
  name: INTEGRATION_NAME,
  version: INTEGRATION_VERSION,
  requires: { core: '>=0.5.177' },
  compatibility: { integration_contract: 2 },
  kind: DIRECT_API_KIND,
  capabilities: [DATA_SOURCE_CAPABILITY, WEBHOOK_CAPABILITY],
  defaultCacheTtlSec: DEFAULT_CACHE_TTL_SEC,
  types: ['ticketing'],
  iconFile: 'assets/icon.svg',
  description:
    'Connect Jira Service Management to monitor customer support requests, SLA cycles, queues, CSAT ratings, ' +
    'organizations and agent performance under the INTERA Customer Support System (css@1.0.0) standard.',
  configSchema: [
    {
      name: SITE_URL_CONFIG_FIELD,
      label: 'Jira site URL (only if the OAuth grant covers several sites)',
      kind: 'string',
      required: false,
    },
    {
      name: SERVICE_DESK_IDS_CONFIG_FIELD,
      label: 'Service Desk IDs or project keys (optional, e.g. SUP, ITSM)',
      kind: 'string',
      required: false,
    },
    {
      name: JQL_SCOPE_CONFIG_FIELD,
      label: 'JQL scope (optional, e.g. labels not in (archived))',
      kind: 'string',
      required: false,
    },
  ],
  webhooks: [
    {
      key: OAUTH_CALLBACK_HANDLER_KEY,
      methods: ['GET'],
      registration: 'auto',
    },
  ],
};
