declare const module: { exports: unknown };
import { jsmDataQueryExecutors } from './data-sources/jsm-data-query-executors.source';
import { jsmDataSources } from './data-sources/jsm-data-sources.source';
import { manifest } from './manifest';
import { onWebhook, registerWebhook } from './oauth-callback';
import { provisionInstance } from './provisioning';
import { testConnection } from './test-connection';

module.exports = {
  manifest,
  dataSources: jsmDataSources,
  getDataSources: () => jsmDataSources,
  kpiDataProviders: jsmDataQueryExecutors,
  provisionInstance,
  testConnection,
  registerWebhook,
  onWebhook,
};
