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
  OFAC_LIST_URL_CONFIG_FIELD,
  OFAC_SDN_XML_URL,
  SANCTIONED_VESSELS_SOURCE_DESCRIPTION,
  SANCTIONED_VESSELS_SOURCE_ID,
  SANCTIONED_VESSELS_SOURCE_NAME,
  UK_LIST_URL_CONFIG_FIELD,
  UK_SANCTIONS_LIST_XML_URL,
} from '../constants';
import { EU_FIELDS, EU_IMO_FIELDS, loadEuList } from '../lists/eu/eu-fsf';
import { getList, type ISanctionsList } from '../lists/list-cache';
import { loadOfacVessels } from '../lists/ofac/ofac-sdn-vessels';
import { loadUkVessels } from '../lists/uk/uk-sanctions-vessels';
import { VESSEL_FIELDS } from '../lists/vessels/vessel-fields';
import type {
  IDataSource,
  IDataSourceContext,
  IDataSourceFieldDescriptor,
  IDataSourcePage,
  IDataSourceParams,
  SanctionsRecord,
} from '../types';

/**
 * One file downloaded from a publisher and read into rows. Caching is the
 * same for every file, through {@link getList}, keyed by its address.
 */
export interface ISanctionsListFile {
  name: string;
  /** What one row is, for the connection test's summary ("names", "vessels"). */
  rowNoun: string;
  /** The download address for an instance: its override, else the default. */
  resolveUrl(config: Record<string, unknown> | undefined): string;
  load(url: string): Promise<ISanctionsList>;
}

/**
 * What distinguishes one name list from another. Everything after the
 * download — caching, filtering, grouping, paging — is the same for every
 * list, so the next one is one more definition in {@link SANCTIONS_LISTS}
 * plus its reader, and nothing here.
 */
export interface ISanctionsListDefinition extends ISanctionsListFile {
  id: string;
  description: string;
  fields: IDataSourceFieldDescriptor[];
}

export const EU_SANCTIONS_LIST: ISanctionsListDefinition = {
  id: EU_SANCTIONS_SOURCE_ID,
  name: EU_SANCTIONS_SOURCE_NAME,
  rowNoun: 'names',
  description: EU_SANCTIONS_SOURCE_DESCRIPTION,
  fields: EU_FIELDS,
  resolveUrl: (config) => resolveConfigUrl(config, EU_LIST_URL_CONFIG_FIELD, EU_FSF_XML_URL),
  load: loadEuList,
};

export const SANCTIONS_LISTS: ISanctionsListDefinition[] = [EU_SANCTIONS_LIST];

/**
 * The lists whose ships feed `sanctioned_vessels`, each read into rows of
 * {@link VESSEL_FIELDS}. The next ship list is one more entry here.
 */
export const VESSEL_LISTS: ISanctionsListFile[] = [
  {
    name: 'OFAC SDN vessels',
    rowNoun: 'IMO numbers',
    resolveUrl: (config) =>
      resolveConfigUrl(config, OFAC_LIST_URL_CONFIG_FIELD, OFAC_SDN_XML_URL),
    load: loadOfacVessels,
  },
  {
    name: 'UK Sanctions List ships',
    rowNoun: 'IMO numbers',
    resolveUrl: (config) =>
      resolveConfigUrl(config, UK_LIST_URL_CONFIG_FIELD, UK_SANCTIONS_LIST_XML_URL),
    load: loadUkVessels,
  },
];

/** Every file this package downloads, for the connection test. */
export const ALL_LIST_FILES: ISanctionsListFile[] = [...SANCTIONS_LISTS, ...VESSEL_LISTS];

export function loadList(
  list: ISanctionsListFile,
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

/**
 * Rows of every ship list, one list after the other. All lists must load: a
 * fleet check answered from OFAC alone while the UK download failed would
 * read as "not on the UK list", so the query fails instead.
 */
function createVesselDataSource(lists: ISanctionsListFile[]): IDataSource {
  const evaluationSchema = buildEvaluationSchema(VESSEL_FIELDS);

  return {
    id: SANCTIONED_VESSELS_SOURCE_ID,
    name: SANCTIONED_VESSELS_SOURCE_NAME,
    description: SANCTIONED_VESSELS_SOURCE_DESCRIPTION,
    fields: VESSEL_FIELDS,

    async getData(
      params: IDataSourceParams,
      context: IDataSourceContext,
    ): Promise<unknown[] | IDataSourcePage> {
      const loaded = await awaitWithSignal(
        Promise.all(lists.map((list) => loadList(list, context?.config))),
        context?.signal,
      );
      const rows: SanctionsRecord[] = loaded.flatMap((list) => list.rows);
      return executeInMemoryQuery(rows, params, evaluationSchema);
    },
  };
}

export const sanctionsDataSources: IDataSource[] = [
  ...SANCTIONS_VIEWS.map(createViewDataSource),
  createVesselDataSource(VESSEL_LISTS),
];
