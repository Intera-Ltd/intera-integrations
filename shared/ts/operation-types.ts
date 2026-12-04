/**
 * Unified Integration Operations contract (Integration Contract 2, INTERA Core >=0.5.363).
 *
 * Symmetric to `IDataSource` on the read side: an integration exposes
 * `getOperations(): IIntegrationOperation[]` as the single mechanism for
 * interactive writes/callbacks (`PAGES`, `operation_form`, `action_button`,
 * row actions) and universal 1-way `DataSync` targets (`entity` binding).
 */

export const OPERATION_ID_MAX_LENGTH = 80;
export const OPERATION_ID_REGEX = /^[a-z0-9](?:[a-z0-9._-]{0,78}[a-z0-9])?$/;

export const OPERATION_KINDS = [
  'upsert',
  'create',
  'update',
  'close',
  'delete',
  'command',
] as const;
export type TOperationKind = (typeof OPERATION_KINDS)[number];

export const OPERATION_DANGER_LEVELS = [
  'low',
  'medium',
  'high',
  'critical',
] as const;
export type TOperationDangerLevel = (typeof OPERATION_DANGER_LEVELS)[number];

export const OPERATION_FIELD_TYPES = [
  'text',
  'number',
  'currency',
  'date',
  'datetime',
  'boolean',
  'select',
  'multiselect',
  'textarea',
  'hidden',
  'json',
  'asset_ref',
  'datasource_lookup',
] as const;
export type TOperationFieldType = (typeof OPERATION_FIELD_TYPES)[number];

export interface IOperationFieldOption {
  value: string;
  label?: string;
}

export interface IOperationLookupDependency {
  field: string;
  param: string;
}

export interface IOperationLookupParams {
  search: string;
  searchFields: string[];
  limit: number;
  equals: Record<string, string | number | boolean>;
}

export interface IOperationFieldDescriptor {
  name: string;
  label?: string;
  type: TOperationFieldType;
  required?: boolean;
  options?: Array<string | IOperationFieldOption>;
  default?: string | number | boolean | string[];
  placeholder?: string;
  min?: number;
  max?: number;
  step?: number;
  pattern?: string;
  asset_type?: string;
  datasource?: string;
  value_field?: string;
  label_field?: string;
  search_fields?: string[];
  min_search_length?: number;
  page_size?: number;
  depends_on?: IOperationLookupDependency;
  static_filter?: Record<string, string | number | boolean>;
  ref_entity_key?: string;
}

export type TOperationValidationRule = 'required' | 'min' | 'max' | 'pattern';

export interface IOperationValidationRule {
  field: string;
  rule: TOperationValidationRule;
  value?: unknown;
  message?: string;
}

export interface IOperationAfterSuccess {
  refresh_datasources?: string[];
  refresh_metrics?: string[];
}

export interface IOperationEntityBinding {
  key: string;
  label?: string;
  readDatasourceId?: string;
  identityField?: string;
}

export type TOperationCaller = 'page' | 'data_sync' | 'system';

export interface IOperationContext {
  userId: string;
  email: string;
  roles: string[];
  caller: TOperationCaller;
  dashboardId?: string;
  assetId?: string;
  licenseGuid: string | null;
  ipAddress?: string;
  auditId: string;
  correlationId?: string;
  instanceId: string;
  instanceSlug: string | null;
  config: Record<string, unknown>;
  signal?: AbortSignal;
}

export type IOperationDynamicFieldsContext = Pick<
  IOperationContext,
  'instanceId' | 'instanceSlug' | 'config' | 'signal'
>;

export interface IOperationItemInput {
  idempotencyKey: string;
  targetId?: string;
  payload: Record<string, unknown>;
  touchedFields?: string[];
  enrichmentOnly?: boolean;
}

export type TOperationItemOutcome =
  | 'created'
  | 'updated'
  | 'closed'
  | 'deleted'
  | 'unchanged'
  | 'executed'
  | 'failed';

export interface IOperationItemResult {
  index: number;
  ok: boolean;
  outcome?: TOperationItemOutcome;
  externalReference?: string;
  externalCode?: string;
  statusCode?: number;
  message?: string;
  details?: Record<string, unknown>;
}

export interface IIntegrationOperationDescriptor {
  id: string;
  name: string;
  description?: string;
  kind: TOperationKind;
  entity?: IOperationEntityBinding;
  dangerLevel?: TOperationDangerLevel;
  confirmationRequired?: boolean;
  auditRequired?: boolean;
  inputFields: IOperationFieldDescriptor[];
  validation?: IOperationValidationRule[];
  maxBatchSize?: number;
  successMessage?: string;
  failureMessage?: string;
  afterSuccess?: IOperationAfterSuccess;
}

export interface IIntegrationOperation extends IIntegrationOperationDescriptor {
  getDynamicFields?(
    context: IOperationDynamicFieldsContext,
  ): Promise<IOperationFieldDescriptor[]>;

  /**
   * Optional pure canonicalizer invoked by `DataSync` after projecting a source
   * row so `preview` and `apply` compare against the exact field values the
   * target system will persist.
   */
  normalizePayload?(
    payload: Record<string, unknown>,
    touchedFields: readonly string[],
  ): Record<string, unknown>;

  execute?(
    item: IOperationItemInput,
    context: IOperationContext,
  ): Promise<Omit<IOperationItemResult, 'index'>>;

  executeBatch?(
    items: IOperationItemInput[],
    context: IOperationContext,
  ): Promise<IOperationItemResult[]>;
}

export interface IInvokeOperationBatchOptions {
  concurrency?: number;
  /**
   * Optional deadline (ms) enforced independently on EACH chunk (when
   * `executeBatch` is implemented) or EACH item (when single-item `execute` is
   * implemented). When the deadline elapses, the per-chunk/per-item
   * `AbortSignal` passed via `context.signal` is aborted so in-flight HTTP/I/O
   * stops immediately without failing already-completed chunks.
   */
  timeoutMs?: number;
}

export async function invokeIntegrationOperationBatch(
  operation: IIntegrationOperation,
  items: readonly IOperationItemInput[],
  context: IOperationContext,
  options?: IInvokeOperationBatchOptions,
): Promise<IOperationItemResult[]> {
  if (items.length === 0) {
    return [];
  }

  if (typeof operation.executeBatch === 'function') {
    const executeBatchFn = operation.executeBatch.bind(operation);
    const chunkSize = Math.max(1, operation.maxBatchSize ?? items.length);
    const allResults: IOperationItemResult[] = [];

    for (let offset = 0; offset < items.length; offset += chunkSize) {
      const slice = items.slice(offset, offset + chunkSize);
      if (context.signal?.aborted) {
        for (let i = 0; i < slice.length; i += 1) {
          allResults.push({
            index: offset + i,
            ok: false,
            outcome: 'failed',
            message: 'Operation aborted',
          });
        }
        continue;
      }

      try {
        const batchResults = await runWithSignalDeadline(
          options?.timeoutMs,
          context.signal,
          (chunkSignal) =>
            executeBatchFn(
              slice,
              chunkSignal ? { ...context, signal: chunkSignal } : context,
            ),
        );
        const seenInChunk = new Set<number>();
        for (const res of batchResults) {
          if (
            typeof res.index !== 'number' ||
            res.index < 0 ||
            res.index >= slice.length ||
            seenInChunk.has(res.index)
          ) {
            continue;
          }
          seenInChunk.add(res.index);
          allResults.push({
            ...res,
            index: offset + res.index,
          });
        }
        for (let i = 0; i < slice.length; i += 1) {
          if (!seenInChunk.has(i)) {
            allResults.push({
              index: offset + i,
              ok: false,
              outcome: 'failed',
              message: 'Target integration omitted batch result for item',
            });
          }
        }
      } catch (err: unknown) {
        const message = err instanceof Error ? err.message : String(err);
        for (let i = 0; i < slice.length; i += 1) {
          allResults.push({
            index: offset + i,
            ok: false,
            outcome: 'failed',
            message,
          });
        }
      }
    }
    return allResults;
  }

  if (typeof operation.execute === 'function') {
    const executeFn = operation.execute.bind(operation);
    const concurrency = Math.max(
      1,
      Math.min(options?.concurrency ?? 1, items.length),
    );
    const results = new Array<IOperationItemResult>(items.length);
    let cursor = 0;

    const worker = async (): Promise<void> => {
      while (cursor < items.length) {
        const currentIndex = cursor;
        cursor += 1;
        if (context.signal?.aborted) {
          results[currentIndex] = {
            index: currentIndex,
            ok: false,
            outcome: 'failed',
            message: 'Operation aborted',
          };
          continue;
        }
        try {
          const single = await runWithSignalDeadline(
            options?.timeoutMs,
            context.signal,
            (itemSignal) =>
              executeFn(
                items[currentIndex],
                itemSignal ? { ...context, signal: itemSignal } : context,
              ),
          );
          results[currentIndex] = {
            ...single,
            index: currentIndex,
          };
        } catch (err: unknown) {
          results[currentIndex] = {
            index: currentIndex,
            ok: false,
            outcome: 'failed',
            message: err instanceof Error ? err.message : String(err),
          };
        }
      }
    };

    await Promise.all(Array.from({ length: concurrency }, () => worker()));
    return results;
  }

  throw new Error(
    `Integration operation "${operation.id}" implements neither execute() nor executeBatch()`,
  );
}

async function runWithSignalDeadline<T>(
  timeoutMs: number | undefined,
  parentSignal: AbortSignal | undefined,
  work: (signal?: AbortSignal) => Promise<T>,
): Promise<T> {
  if (timeoutMs === undefined || timeoutMs <= 0) {
    return work(parentSignal);
  }

  const controller = new AbortController();
  const onParentAbort = (): void => {
    controller.abort(parentSignal?.reason);
  };

  if (parentSignal) {
    if (parentSignal.aborted) {
      controller.abort(parentSignal.reason);
    } else {
      parentSignal.addEventListener('abort', onParentAbort, { once: true });
    }
  }

  let timerHandle: ReturnType<typeof setTimeout> | undefined;
  const timeoutPromise = new Promise<never>((_, reject) => {
    timerHandle = setTimeout(() => {
      const timeoutErr = new Error(
        `Integration operation timed out after ${timeoutMs}ms`,
      );
      controller.abort(timeoutErr);
      reject(timeoutErr);
    }, timeoutMs);
  });

  try {
    return await Promise.race([work(controller.signal), timeoutPromise]);
  } finally {
    if (timerHandle !== undefined) {
      clearTimeout(timerHandle);
    }
    if (parentSignal) {
      parentSignal.removeEventListener('abort', onParentAbort);
    }
  }
}
