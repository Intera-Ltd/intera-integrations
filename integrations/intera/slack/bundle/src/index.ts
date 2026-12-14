import { SLACK_PROVIDER_KEY } from './constants';
import { manifest } from './manifest';
import { createSlackTransport } from './transport';

// The Core loader reads the top-level `manifest`, `dataSources` and
// `messagingTransports` exports of dist/index.js. There are no data sources.
export { manifest };

export const dataSources: never[] = [];

export function getDataSources(): never[] {
  return dataSources;
}

export const messagingTransports = {
  [SLACK_PROVIDER_KEY]: createSlackTransport(),
};
