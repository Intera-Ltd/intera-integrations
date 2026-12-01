import { createJsmClient } from '../api/jsm-client';
import { readPluginConfig } from '../config';
import { SOURCE_ID_PREFIX } from '../constants';
import type { IDataSource, IDataSourceContext, IDataSourceParams } from '../types';
import { normalizeDataQuery } from '@intera-integrations/shared';
import { JSM_CSS_PROVISIONS } from './jsm-css-provisions';
import { JSM_SOURCES, type IJsmSourceDefinition } from './jsm-sources.generated';

export function apiPath(definition: IJsmSourceDefinition): string {
  return `/api/Source/${encodeURIComponent(definition.apiSource)}/query`;
}

function createDataSource(definition: IJsmSourceDefinition): IDataSource {
  const providesGlobal = JSM_CSS_PROVISIONS[definition.apiSource];
  return {
    id: `${SOURCE_ID_PREFIX}${definition.apiSource}`,
    name: definition.name,
    description: definition.description,
    fields: definition.fields,
    ...(providesGlobal !== undefined ? { providesGlobal } : {}),
    async getData(params: IDataSourceParams, context: IDataSourceContext): Promise<unknown> {
      const query = normalizeDataQuery(params);
      const client = createJsmClient(readPluginConfig(context));
      return client.query(apiPath(definition), query, context?.signal);
    },
  };
}

export const jsmDataSources: IDataSource[] = JSM_SOURCES.map(createDataSource);
