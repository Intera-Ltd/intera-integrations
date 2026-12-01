import { isSignedIn } from './api/connection';
import { createJsmClient } from './api/jsm-client';
import { parsePluginConfig } from './config';
import { SOURCE_ID_PREFIX } from './constants';
import { JSM_SOURCES } from './data-sources/jsm-sources.generated';
import type {
  DataSourceFieldType,
  IDataSourceFieldDescriptor,
  IIntegrationProvisionContext,
  IIntegrationProvisionResult,
} from './types';

const TICKETS_API_SOURCE = 'tickets';

interface ICustomFieldDescriptor {
  name: string;
  label: string;
  type: 'Text' | 'Number' | 'Date' | 'Flag';
  custom_type?: string | null;
}

const TYPES: Record<ICustomFieldDescriptor['type'], DataSourceFieldType> = {
  Text: 'string',
  Number: 'number',
  Date: 'date',
  Flag: 'boolean',
};

export async function provisionInstance(
  context: IIntegrationProvisionContext,
): Promise<IIntegrationProvisionResult> {
  const client = createJsmClient(parsePluginConfig(context.config));

  if (!isSignedIn(await client.getOAuthStatus(context.signal))) {
    await client.get('/api/Schema/sources', undefined, context.signal);
    return { dataSources: [] };
  }

  const data = await client.get('/api/Schema/custom-fields', undefined, context.signal);
  const customFields = Array.isArray(data) ? (data as ICustomFieldDescriptor[]) : [];

  const tickets = JSM_SOURCES.find((source) => source.apiSource === TICKETS_API_SOURCE);
  if (!tickets) {
    return { dataSources: [] };
  }

  const known = new Set(tickets.fields.map((field) => field.name));
  const custom = customFields
    .filter((field) => typeof field.name === 'string' && !known.has(field.name))
    .map(
      (field): IDataSourceFieldDescriptor => ({
        name: field.name,
        type: TYPES[field.type] ?? 'string',
        label: field.label,
      }),
    );

  return {
    dataSources: [{ id: `${SOURCE_ID_PREFIX}${tickets.apiSource}`, fields: [...tickets.fields, ...custom] }],
  };
}
