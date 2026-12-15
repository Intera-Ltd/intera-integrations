# Bundle contract

The bundle is the part of an integration that Core runs. This page describes
**Integration Contract 2**, the current one.

The SDK package is not published yet. Each bundle keeps a small local copy of
the contract types it uses in `src/types.ts` (see the templates) and has **no
runtime dependencies**. Core checks the shape of the module when it loads it,
so a mismatch fails at load time with a clear message.

## Module

- `dist/index.js`, **CommonJS**, runs on Node.js 22 inside Core.
- Only `dist/` goes into the artifact. There is no `node_modules`: if you need
  a library at runtime, bundle it into `dist/` with a bundler, or better, keep
  the dependency in your [service](docker-services.md).
- Core loads integrations at startup. Installing or updating one restarts Core;
  there is no hot reload.

Top-level exports Core reads:

| Export | Required | What it is |
| --- | --- | --- |
| `manifest` | yes | Runtime manifest, below |
| `dataSources` | for data | Array of data sources |
| `getDataSources()` | recommended | Returns the same array |
| `getOperations()` | for writes / DataSync | Returns `IIntegrationOperation[]` (unified interactive & 1-way sync write operations) |
| `testConnection(context)` | no | "Test connection" button in INTERA |

The contract has more extension points (inbound webhooks, integration events,
widgets, messaging transports). They will get their own
templates here; ask in an issue if you need one now.

## Runtime manifest

```ts
export const manifest = {
  id: 'acme_billing',             // = runtime_id in manifest.yaml
  name: 'Acme Billing',
  version: '1.2.0',               // = version in manifest.yaml
  kind: 'readonly_api',           // direct_api | readonly_api | legacy
  capabilities: ['datasource'],
  defaultCacheTtlSec: 60,         // >= 0
  configSchema: [                 // connection settings the administrator fills
    { name: 'base_url', label: 'API base URL', kind: 'string', required: true },
    { name: 'api_key', label: 'API key', kind: 'secret', required: true },
  ],
  compatibility: { integration_contract: 2 },
};
```

- `kind`: `readonly_api` for integrations that only read, `direct_api` when
  they also act on the external system (`capabilities: ['datasource', 'operation']` in the runtime manifest, `capabilities: { datasources: true, operations: true }` in `manifest.yaml`).
- `configSchema[].kind`: `string`, `number`, `boolean`, `enum` (with
  `options`) or `secret`. Secrets are stored encrypted and decrypted only when
  Core calls the bundle.
- Do not declare `intera_service_url`: Core provides it for integrations with
  a Docker deployment.

### Setup guide (`setup.md`)

Place connection and credential setup instructions in `setup.md` (English, and
optional `setup.ru.md` for Russian) at the root of the integration folder next
to `manifest.yaml`. Bundles built with `scripts/build-bundle.mjs` automatically
inline these files into `manifest.setup_guide` (`string` or `{ en, ru }`) at
build time — do not duplicate `setup_guide` inside `src/manifest.ts`.

- **File includes.** Use `<!-- include: relative-file.yaml -->` (or
  `<!-- include: relative-file.txt lang=yaml -->`) on its own line to inline a
  file from the integration folder (for example `slack-app-manifest.yaml`) as a
  fenced code block with a Copy button. Leading indentation on the directive
  line is preserved so includes work directly inside list items.
- **Markdown subset.** INTERA Core renders `setup_guide` without raw HTML
  (`@intera/ui` `Markdown`): keep each paragraph and list item on a single line,
  use `**Section title**` on its own line for headings, wrap `snake_case` names
  in backticks, and use fenced code blocks (` ```lang ... ``` `) for configs or
  commands. Avoid Markdown tables, blockquotes, horizontal rules, and relative
  file links.
- **Field references.** Refer to connection and container settings by the labels
  shown in the form (in **bold**) rather than raw internal field names.
- **Limit.** Up to `20 000` characters per language; `scripts/validate-manifest.mjs`
  verifies both the source files and that the built `dist/index.js` matches them.

## Data sources

```ts
interface IDataSource {
  id: string;                     // stable, referenced by metrics and assets
  name: string;
  description?: string;           // supports **bold**, _italic_, `code`, \n
  fields: IFieldDescriptor[];
  getData(params: IDataSourceParams, context: IDataSourceContext): Promise<unknown[]>;
}

interface IFieldDescriptor {
  name: string;
  type: 'string' | 'number' | 'boolean' | 'date' | 'enum';
  label?: string;
  enumValues?: string[];
  identity?: boolean;             // part of the record key
}
```

- **Fields.** Describe every column you return. Fields with `identity: true`
  form the record key; with one identity field a data source can feed both
  metrics and assets. Keep the order of identity fields stable between
  versions.
- **`params`.** May carry `from`, `to`, `limit`, `offset` and query parts such
  as `filter` and `expressions`. When a part is absent, return the rows as
  they are; never throw because an optional part is missing.
- **`context.config`** — the decrypted connection settings.
- **`context.signal`** — set on automatic reads that have a deadline
  (30 seconds by default). **Forward it to every HTTP call**, combined with
  your own timeout, so the request really stops when Core gives up:

  ```ts
  const signal = context.signal
    ? AbortSignal.any([context.signal, AbortSignal.timeout(10_000)])
    : AbortSignal.timeout(10_000);
  await fetch(url, { signal });
  ```

## Test connection

```ts
export async function testConnection(context: {
  config: Record<string, unknown>;
  instanceId: string | null;
  instanceSlug: string | null;
}): Promise<{ detail?: string } | void> {
  // Resolve = success, throw = failure. Make one cheap call.
}
```

The `detail` and error messages are shown to the administrator and may reach
logs: never include secrets or raw upstream responses in them.

## Operations (writes and 1-way DataSync targets)

Integrations that mutate records or invoke callbacks on the external system
export `getOperations(): IIntegrationOperation[]` (requires INTERA Core
`>=0.6.0`). One operation contract serves both:

1. **Interactive UI (`PAGES`, `operation_form`, `action_button`, row actions)** —
   Core renders fields, `datasource_lookup` pickers, confirmation dialogs, and
   role ACLs directly from `inputFields` (plus optional runtime
   `getDynamicFields(context)`).
2. **Universal 1-way `DataSync` (`Integration A -> Integration B`)** — any
   `upsert` / `close` operation declaring `entity: { key, label?, readDatasourceId?, identityField? }`
   automatically appears as a target entity in `/admin/data-sync` with
   `data_sync_identity_map`, per-definition `SHA-256` payload deduplication,
   declarative `sync_ref` foreign-key resolution (`ref_entity_key`), and
   `target_authoritative` cutover locks.

```ts
export function getOperations(): IIntegrationOperation[] {
  return [
    {
      id: 'customers.upsert',
      name: 'Upsert Customer',
      kind: 'upsert', // 'upsert' | 'create' | 'update' | 'close' | 'delete' | 'command'
      entity: {
        key: 'customers',
        label: 'Customers',
        readDatasourceId: 'customers',
        identityField: 'id',
      },
      maxBatchSize: 200,
      inputFields: [
        { name: 'code', label: 'Code', type: 'text', required: true },
        { name: 'name', label: 'Name', type: 'text', required: true },
      ],
      async executeBatch(items, context) {
        // Implement either execute(item, context) or executeBatch(items, context).
        // context.config holds decrypted connection settings; forward context.signal!
        return items.map((item, index) => ({
          index,
          ok: true,
          outcome: item.targetId ? 'updated' : 'created',
          externalReference: item.targetId ?? 'new-id',
        }));
      },
    },
  ];
}
```

## Calling your service

For integrations with a Docker deployment, Core passes the container address
(for example `http://<container>:8080`) in `context.config.intera_service_url`
to data sources and `testConnection`. Read it from there on every call, never
hardcode it, and fail with a clear message when it is missing. See
[`hello-dotnet`](../integrations/intera/hello-dotnet/bundle/src/service-client.ts).
