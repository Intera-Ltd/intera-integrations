import { isSignedIn, resolvePendingAuthorization } from './api/connection';
import { createJsmClient } from './api/jsm-client';
import { parsePluginConfig } from './config';
import type { ITestConnectionContext, ITestConnectionResult } from './types';

export async function testConnection(context: ITestConnectionContext): Promise<ITestConnectionResult> {
  const client = createJsmClient(parsePluginConfig(context?.config ?? {}));

  const status = await client.getOAuthStatus(context?.signal);
  if (!isSignedIn(status)) {
    return resolvePendingAuthorization(client, status, context);
  }

  const data = await client.query(
    '/api/Source/service_desks/query',
    {
      result: {
        expressions: [
          { alias: 'jira_site_url', expression: { type: 'field', field: 'jira_site_url' } },
          { alias: 'service_desks', expression: { type: 'aggregate', action: 'count' } },
        ],
        groupBy: ['jira_site_url'],
      },
    },
    context?.signal,
  );
  const rows = Array.isArray(data) ? (data as Array<Record<string, unknown>>) : [];
  const site = typeof rows[0]?.jira_site_url === 'string' ? rows[0].jira_site_url : undefined;
  const desks = typeof rows[0]?.service_desks === 'number' ? ` (${rows[0].service_desks} service desks)` : '';

  return {
    status: 'ok',
    detail: site
      ? `Jira Service Management: ${site}${desks}`
      : 'Jira Service Management: connected, no service desks visible',
  };
}
