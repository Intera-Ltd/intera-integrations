import { powersoft365DataSources } from './data-sources/powersoft365-data-sources.source';
import { manifest } from './manifest';
import { testConnection } from './test-connection';
import type { IDataSource } from './types';

export const dataSources: IDataSource[] = powersoft365DataSources;

export function getDataSources(): IDataSource[] {
  return powersoft365DataSources;
}

export { manifest, testConnection };
