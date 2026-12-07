import {
  awaitWithSignal,
  buildEvaluationSchema,
  executeInMemoryQuery,
} from '@intera-integrations/shared';
import { resolveConfigUrl } from '../config';
import {
  EU_FSF_XML_URL,
  EU_LIST_URL_CONFIG_FIELD,
  EU_SANCTIONS_IMO_SOURCE_DESCRIPTION,
  EU_SANCTIONS_IMO_SOURCE_ID,
  EU_SANCTIONS_IMO_SOURCE_NAME,
  EU_SANCTIONS_SOURCE_DESCRIPTION,
  EU_SANCTIONS_SOURCE_ID,
  EU_SANCTIONS_SOURCE_NAME,
} from '../constants';
import { EU_FIELDS, EU_IMO_FIELDS, loadEuList } from '../lists/eu/eu-fsf';
import { getList, type ISanctionsList } from '../lists/list-cache';
import type {
  IDataSource,
  IDataSourceContext,
  IDataSourceFieldDescriptor,
  IDataSourcePage,
  IDataSourceParams,
} from '../types';

/**
 * What distinguishes one list from another. Everything after the download —
 * caching, filtering, grouping, paging — is the same for every list, so the
 * next list (OFAC, UK, UN, …) is one more definition in {@link SANCTIONS_LISTS}
 * plus its reader, and nothing here.
 */
export interface ISanctionsListDefinition {
  id: string;
  name: string;
  description: string;
  fields: IDataSourceFieldDescriptor[];
  /** The download address for an instance: its override, else the default. */
  resolveUrl(config: Record<string, unknown> | undefined): string;
  load(url: string): Promise<ISanctionsList>;
}

export const EU_SANCTIONS_LIST: ISanctionsListDefinition = {
  id: EU_SANCTIONS_SOURCE_ID,
  name: EU_SANCTIONS_SOURCE_NAME,
  description: EU_SANCTIONS_SOURCE_DESCRIPTION,
  fields: EU_FIELDS,
  resolveUrl: (config) => resolveConfigUrl(config, EU_LIST_URL_CONFIG_FIELD, EU_FSF_XML_URL),
  load: loadEuList,
};

export const SANCTIONS_LISTS: ISanctionsListDefinition[] = [EU_SANCTIONS_LIST];

export function loadList(
  list: ISanctionsListDefinition,
  config: Record<string, unknown> | undefined,
): Promise<ISanctionsList> {
  const url = list.resolveUrl(config);
  return getList(url, list.load);
}

/**
 * A data source over one downloaded list: the list itself, or another cut of
 * the same download (the IMO numbers). Every view of a list shares its one
 * cached copy.
 */
interface ISanctionsView {
  id: string;
  name: string;
  description: string;
  fields: IDataSourceFieldDescriptor[];
  list: ISanctionsListDefinition;
  rows(list: ISanctionsList): ISanctionsList['rows'];
}

const listView = (list: ISanctionsListDefinition): ISanctionsView => ({
  id: list.id,
  name: list.name,
  description: list.description,
  fields: list.fields,
  list,
  rows: (loaded) => loaded.rows,
});

export const EU_SANCTIONS_IMO_VIEW: ISanctionsView = {
  id: EU_SANCTIONS_IMO_SOURCE_ID,
  name: EU_SANCTIONS_IMO_SOURCE_NAME,
  description: EU_SANCTIONS_IMO_SOURCE_DESCRIPTION,
  fields: EU_IMO_FIELDS,
  list: EU_SANCTIONS_LIST,
  rows: (loaded) => loaded.imoRows,
};

const SANCTIONS_VIEWS: ISanctionsView[] = [
  ...SANCTIONS_LISTS.map(listView),
  EU_SANCTIONS_IMO_VIEW,
];

function createViewDataSource(view: ISanctionsView): IDataSource {
  const evaluationSchema = buildEvaluationSchema(view.fields);

  return {
    id: view.id,
    name: view.name,
    description: view.description,
    fields: view.fields,

    async getData(
      params: IDataSourceParams,
      context: IDataSourceContext,
    ): Promise<unknown[] | IDataSourcePage> {
      const loaded = await awaitWithSignal(
        loadList(view.list, context?.config),
        context?.signal,
      );
      return executeInMemoryQuery(view.rows(loaded), params, evaluationSchema);
    },
  };
}

export const sanctionsDataSources: IDataSource[] =
  SANCTIONS_VIEWS.map(createViewDataSource);
