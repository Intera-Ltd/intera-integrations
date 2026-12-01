import { TELEGRAM_PROVIDER_KEY } from './constants';
import { manifest } from './manifest';
import { createTelegramTransport } from './transport';

// The Core loader reads the top-level `manifest`, `dataSources` and
// `messagingTransports` exports of dist/index.js. There are no data sources.
export { manifest };

export const dataSources: never[] = [];

export function getDataSources(): never[] {
  return dataSources;
}

export const messagingTransports = {
  [TELEGRAM_PROVIDER_KEY]: createTelegramTransport(),
};
