import {
  analyzeQuery,
  awaitWithSignal,
  buildEvaluationSchema,
  executeInMemoryQuery,
} from '@intera-integrations/shared';
import { readPowersoft365Config } from '../config';
import { Powersoft365Reader } from '../powersoft365/reader';
import type { IDataSource, IDataSourceContext, IDataSourcePage, IDataSourceParams } from '../types';
import type { IPowersoft365SourceDefinition } from './source-definition';
import { accountingTransactionsSource, journalEntriesSource } from './sources/accounting-sources';
import { customerReceiptsSource, customersSource } from './sources/customer-sources';
import { loyaltyInvoicesSource, salesSource } from './sources/operational-sources';
import {
  accountingTransactionTypesSource,
  accountsSource,
  bankAccountsSource,
  currenciesSource,
  organisationSource,
  taxRatesSource,
} from './sources/reference-sources';

/**
 * 8 `financial_accounting@1.0.0` standard-mapped datasources followed by
 * 4 native-only operational/accounting Powersoft365 datasources.
 */
export const POWERSOFT365_SOURCES: IPowersoft365SourceDefinition[] = [
  organisationSource,
  accountsSource,
  bankAccountsSource,
  currenciesSource,
  taxRatesSource,
  customersSource,
  customerReceiptsSource,
  journalEntriesSource,
  accountingTransactionsSource,
  accountingTransactionTypesSource,
  salesSource,
  loyaltyInvoicesSource,
];

function createDataSource(definition: IPowersoft365SourceDefinition): IDataSource {
  const evaluationSchema = buildEvaluationSchema(definition.fields);

  return {
    id: definition.id,
    name: definition.name,
    description: definition.description,
    fields: definition.fields,
    ...(definition.providesGlobal !== undefined ? { providesGlobal: definition.providesGlobal } : {}),

    async getData(params: IDataSourceParams, context: IDataSourceContext): Promise<unknown[] | IDataSourcePage> {
      const config = readPowersoft365Config(context);
      const reader = new Powersoft365Reader(config, context.signal);
      const readAtIso = new Date().toISOString();
      const shape = analyzeQuery(params, params.weekStart, undefined, params.timeZone);
      const rows = await awaitWithSignal(
        definition.load(reader, shape, params, readAtIso),
        context.signal,
      );
      const normalizedParams: IDataSourceParams =
        params.expressions === undefined && params.result !== undefined
          ? {
              ...params,
              expressions: params.result.expressions,
              groupBy: params.groupBy ?? params.result.groupBy,
            }
          : params;
      return executeInMemoryQuery(rows, normalizedParams, evaluationSchema);
    },
  };
}

export const powersoft365DataSources: IDataSource[] = POWERSOFT365_SOURCES.map(createDataSource);
