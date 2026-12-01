import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { afterEach, beforeEach, describe, it } from 'node:test';

const require = createRequire(import.meta.url);
const bundle = require('../dist/index.js');
const SERVICE_URL = 'http://jsm-service.example.test:8080';
const SERVICE_TOKEN = 'svc-jsm-token-test';
const baseConfig = (extra = {}) => ({
  intera_service_url: SERVICE_URL,
  intera_service_token: SERVICE_TOKEN,
  ...extra,
});

let calls;
let respond;
const realFetch = globalThis.fetch;

beforeEach(() => {
  calls = [];
  respond = () =>
    new Response(
      JSON.stringify({
        ok: true,
        data: [{ ticket_id: '10482', ticket_number: 'SUP-248', subject: 'VPN issue' }],
        error: null,
      }),
      { status: 200 },
    );
  globalThis.fetch = async (url, init) => {
    calls.push({ url: String(url), init });
    return respond(String(url), init);
  };
});

afterEach(() => {
  globalThis.fetch = realFetch;
});

const context = (config, extra = {}) => ({ userId: 'u1', roles: ['admin'], config, ...extra });
const tickets = () => bundle.dataSources.find((s) => s.id === 'jsm_tickets');

describe('jira-service-management bundle contract', () => {
  it('exports manifest, dataSources, getDataSources, provisionInstance, testConnection, and webhook hooks', () => {
    assert.equal(bundle.manifest.id, 'intera-jira-service-management-integration');
    assert.equal(bundle.manifest.version, '1.0.0');
    assert.equal(bundle.manifest.requires.core, '>=0.5.177');
    assert.equal(bundle.manifest.compatibility.integration_contract, 2);
    assert.deepEqual(bundle.manifest.capabilities, ['datasource', 'webhook']);
    assert.deepEqual(
      bundle.manifest.configSchema.map((f) => f.name),
      ['siteUrl', 'serviceDeskIds', 'jqlScope'],
    );
    assert.equal(bundle.manifest.webhooks?.[0]?.key, 'oauth-callback');
    assert.equal(bundle.dataSources.length, 20);
    assert.deepEqual(bundle.getDataSources(), bundle.dataSources);
    assert.equal(typeof bundle.testConnection, 'function');
    assert.equal(typeof bundle.provisionInstance, 'function');
    assert.equal(typeof bundle.registerWebhook, 'function');
    assert.equal(typeof bundle.onWebhook, 'function');
  });

  it('declares injective providesGlobal mappings for all 12 css@1.0.0 integration standards and keeps 8 JSM sources unmapped', () => {
    const provided = bundle.dataSources.filter((s) => s.providesGlobal !== undefined);
    const companion = bundle.dataSources.filter((s) => s.providesGlobal === undefined);
    assert.equal(provided.length, 12);
    assert.equal(companion.length, 8);

    const standardIds = provided.map((s) => s.providesGlobal.integrationStandardId).sort();
    assert.deepEqual(standardIds, [
      'css.customers',
      'css.group_memberships',
      'css.groups',
      'css.request_types',
      'css.ticket_attachments',
      'css.ticket_comments',
      'css.ticket_events',
      'css.ticket_metrics',
      'css.ticket_satisfaction',
      'css.ticket_slas',
      'css.tickets',
      'css.users',
    ]);

    for (const source of provided) {
      const localNames = new Set(source.fields.map((f) => f.name));
      const entries = Object.entries(source.providesGlobal.fieldMap);
      assert.ok(entries.length > 0, `${source.id} fieldMap must not be empty`);

      const targets = entries.map(([, localField]) => localField);
      assert.equal(
        new Set(targets).size,
        targets.length,
        `${source.id} providesGlobal.fieldMap must be injective`,
      );

      for (const [globalField, localField] of entries) {
        assert.equal(
          localNames.has(localField),
          true,
          `${source.id} maps global "${globalField}" to unknown local field "${localField}"`,
        );
      }
    }
  });

  it('maintains valid lookup target datasources and fields across all 20 sources', () => {
    const byId = new Map(bundle.dataSources.map((s) => [s.id, s]));
    for (const source of bundle.dataSources) {
      for (const field of source.fields) {
        if (!field.lookup) continue;
        const target = byId.get(field.lookup.datasource);
        assert.ok(target, `${source.id}.${field.name} references unknown datasource "${field.lookup.datasource}"`);
        const targetFields = new Set(target.fields.map((f) => f.name));
        assert.equal(
          targetFields.has(field.lookup.valueField),
          true,
          `${source.id}.${field.name} lookup valueField "${field.lookup.valueField}" missing on ${target.id}`,
        );
        assert.equal(
          targetFields.has(field.lookup.labelField),
          true,
          `${source.id}.${field.name} lookup labelField "${field.lookup.labelField}" missing on ${target.id}`,
        );
      }
    }
  });

  it('sends Bearer intera_service_token and connection scoping headers on data queries', async () => {
    const rows = await tickets().getData(
      {},
      context(
        baseConfig({
          siteUrl: 'https://acme.atlassian.net',
          serviceDeskIds: 'SUP, ITSM',
          jqlScope: 'labels not in ("archived")',
        }),
      ),
    );
    assert.equal(rows.length, 1);
    assert.equal(calls[0].url, `${SERVICE_URL}/api/Source/tickets/query`);
    assert.equal(calls[0].init.headers.Authorization, `Bearer ${SERVICE_TOKEN}`);
    assert.equal(calls[0].init.headers['X-Jsm-Site'], 'https://acme.atlassian.net');
    assert.equal(calls[0].init.headers['X-Jsm-Service-Desks'], encodeURIComponent('SUP, ITSM'));
    assert.equal(calls[0].init.headers['X-Jsm-Jql-Scope'], encodeURIComponent('labels not in ("archived")'));
  });

  it('validates service URL, blocks link-local metadata endpoints, and redacts service token in errors', async () => {
    await assert.rejects(tickets().getData({}, context({})), /intera_service_url/);
    await assert.rejects(
      tickets().getData({}, context({ intera_service_url: 'ftp://bad.example.test', intera_service_token: SERVICE_TOKEN })),
      /http or https/,
    );
    await assert.rejects(
      tickets().getData(
        {},
        context({ intera_service_url: 'http://169.254.169.254/latest/meta-data', intera_service_token: SERVICE_TOKEN }),
      ),
      /metadata/,
    );

    respond = () =>
      new Response(JSON.stringify({ ok: false, data: null, error: `Auth failed with ${SERVICE_TOKEN}` }), {
        status: 401,
      });
    await assert.rejects(
      tickets().getData({}, context(baseConfig())),
      (err) => {
        assert.equal(err.message.includes(SERVICE_TOKEN), false);
        assert.equal(err.message.includes('[REDACTED]'), true);
        return true;
      },
    );
  });

  it('forwards context.signal cancellation to fetch', async () => {
    const controller = new AbortController();
    respond = (_url, init) =>
      new Promise((_, reject) => {
        init.signal.addEventListener('abort', () => reject(init.signal.reason ?? new Error('aborted')));
        controller.abort(new Error('caller cancelled'));
      });

    await assert.rejects(tickets().getData({}, context(baseConfig(), { signal: controller.signal })), /caller cancelled/);
  });

  it('supports both Basic Auth immediate connection check and OAuth 3LO needs_authorization handshake', async () => {
    respond = (url) => {
      if (url.endsWith('/oauth/status')) {
        return new Response(
          JSON.stringify({
            configured: true,
            has_access_token: true,
            has_refresh_token: false,
            auth_mode: 'basic',
          }),
          { status: 200 },
        );
      }
      return new Response(
        JSON.stringify({
          ok: true,
          data: [{ jira_site_url: 'https://acme.atlassian.net', service_desks: 2 }],
          error: null,
        }),
        { status: 200 },
      );
    };

    const basicRes = await bundle.testConnection({
      config: baseConfig(),
      instanceId: 'i1',
      instanceSlug: 'jsm-acme',
    });
    assert.equal(basicRes.status, 'ok');
    assert.match(basicRes.detail, /2 service desks/);

    respond = (url) => {
      if (url.endsWith('/oauth/status')) {
        return new Response(
          JSON.stringify({
            configured: true,
            has_access_token: false,
            has_refresh_token: false,
            redirect_uri: '',
            auth_mode: 'oauth',
          }),
          { status: 200 },
        );
      }
      if (url.endsWith('/oauth/redirect-uri')) {
        return new Response(JSON.stringify({ ok: true, data: { redirect_uri: 'https://core.example.test/wh' }, error: null }), {
          status: 200,
        });
      }
      return new Response(
        JSON.stringify({ ok: true, data: { url: 'https://auth.atlassian.com/authorize?state=xyz' }, error: null }),
        { status: 200 },
      );
    };

    const oauthRes = await bundle.testConnection({
      config: baseConfig(),
      instanceId: 'i1',
      instanceSlug: 'jsm-acme',
      webhookUrls: [{ handlerKey: 'oauth-callback', url: 'https://core.example.test/wh' }],
    });
    assert.equal(oauthRes.status, 'needs_authorization');
    assert.equal(oauthRes.authorizeUrl, 'https://auth.atlassian.com/authorize?state=xyz');
  });

  it('provisions custom fields onto jsm_tickets once connected and probes /api/Schema/sources before sign-in', async () => {
    respond = (url) => {
      if (url.endsWith('/oauth/status')) {
        return new Response(
          JSON.stringify({ configured: true, has_access_token: false, has_refresh_token: false, auth_mode: 'oauth' }),
          { status: 200 },
        );
      }
      return new Response(JSON.stringify({ ok: true, data: [], error: null }), { status: 200 });
    };

    const preAuth = await bundle.provisionInstance({ config: baseConfig(), instanceId: 'i1', instanceSlug: 's1' });
    assert.deepEqual(preAuth.dataSources, []);

    respond = (url) => {
      if (url.endsWith('/oauth/status')) {
        return new Response(
          JSON.stringify({ configured: true, has_access_token: true, has_refresh_token: false, auth_mode: 'basic' }),
          { status: 200 },
        );
      }
      return new Response(
        JSON.stringify({
          ok: true,
          data: [{ name: 'customfield_10088', label: 'Contract Tier', type: 'Text' }],
          error: null,
        }),
        { status: 200 },
      );
    };

    const provisioned = await bundle.provisionInstance({ config: baseConfig(), instanceId: 'i1', instanceSlug: 's1' });
    assert.equal(provisioned.dataSources.length, 1);
    assert.equal(provisioned.dataSources[0].id, 'jsm_tickets');
    assert.ok(provisioned.dataSources[0].fields.some((f) => f.name === 'customfield_10088' && f.label === 'Contract Tier'));
  });

  it('forwards context.signal during pending OAuth redirect-uri registration and authorize-url lookup', async () => {
    const controller = new AbortController();
    respond = (url, init) => {
      if (url.endsWith('/oauth/status')) {
        return new Response(
          JSON.stringify({
            configured: true,
            has_access_token: false,
            has_refresh_token: false,
            redirect_uri: '',
            auth_mode: 'oauth',
          }),
          { status: 200 },
        );
      }
      if (url.endsWith('/oauth/redirect-uri')) {
        return new Promise((_, reject) => {
          init.signal.addEventListener('abort', () => reject(init.signal.reason ?? new Error('aborted')));
          controller.abort(new Error('oauth handshake cancelled'));
        });
      }
      throw new Error(`Unexpected URL ${url}`);
    };

    await assert.rejects(
      bundle.testConnection({
        config: baseConfig(),
        instanceId: 'i1',
        instanceSlug: 'jsm-acme',
        signal: controller.signal,
        webhookUrls: [{ handlerKey: 'oauth-callback', url: 'https://core.example.test/wh' }],
      }),
      /oauth handshake cancelled/,
    );
  });

  it('registers oauth-callback webhook and relays OAuth callbacks with parameter filtering and HTML escaping', async () => {
    const unknownReg = await bundle.registerWebhook({
      config: baseConfig(),
      handlerKey: 'other-hook',
      webhookUrl: 'https://core.example.test/api/webhooks/jsm-1',
      publicId: 'jsm-1',
    });
    assert.equal(unknownReg.ok, false);
    assert.match(unknownReg.message, /Unknown webhook handler/);

    respond = (url, init) => {
      if (url.endsWith('/oauth/redirect-uri') && init.method === 'PUT') {
        return new Response(
          JSON.stringify({
            ok: true,
            data: { redirect_uri: 'https://core.example.test/api/webhooks/jsm-1', source: 'intera' },
            error: null,
          }),
          { status: 200 },
        );
      }
      if (url.includes('/oauth/callback?')) {
        return new Response('<html><body>Jira Service Management connected</body></html>', {
          status: 200,
          headers: { 'content-type': 'text/html; charset=utf-8' },
        });
      }
      throw new Error(`Unexpected URL ${url}`);
    };

    const reg = await bundle.registerWebhook({
      config: baseConfig(),
      handlerKey: 'oauth-callback',
      webhookUrl: 'https://core.example.test/api/webhooks/jsm-1',
      publicId: 'jsm-1',
    });
    assert.equal(reg.ok, true);
    assert.equal(reg.providerRef, 'https://core.example.test/api/webhooks/jsm-1');

    const baseRequest = {
      method: 'GET',
      rawQuery: 'code=jsm-code&state=jsm-state&extra=ignored',
      headers: {},
      rawBody: Buffer.alloc(0),
      sourceIp: '127.0.0.1',
      receivedAt: new Date(),
    };
    const whContext = {
      config: baseConfig(),
      handlerKey: 'oauth-callback',
      webhookUrl: 'https://core.example.test/api/webhooks/jsm-1',
    };

    const wrongMethod = await bundle.onWebhook({ ...baseRequest, method: 'POST' }, whContext);
    assert.equal(wrongMethod.status, 405);

    const wrongHandler = await bundle.onWebhook(baseRequest, { ...whContext, handlerKey: 'other-hook' });
    assert.equal(wrongHandler.status, 405);

    const missingCode = await bundle.onWebhook({ ...baseRequest, rawQuery: 'state=only-state' }, whContext);
    assert.equal(missingCode.status, 400);
    assert.equal(missingCode.headers['cache-control'], 'no-store');
    assert.match(String(missingCode.body), /Jira Service Management did not connect/);

    calls = [];
    const relayed = await bundle.onWebhook(baseRequest, whContext);
    assert.equal(relayed.status, 200);
    assert.equal(relayed.headers['cache-control'], 'no-store');
    assert.match(String(relayed.body), /Jira Service Management connected/);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].url, `${SERVICE_URL}/oauth/callback?code=jsm-code&state=jsm-state`);
    assert.equal(calls[0].init.headers.Authorization, `Bearer ${SERVICE_TOKEN}`);

    respond = () => Promise.reject(new Error('upstream <script>alert(1)</script> failed'));
    const failedRelay = await bundle.onWebhook(baseRequest, whContext);
    assert.equal(failedRelay.status, 502);
    assert.equal(String(failedRelay.body).includes('<script>'), false);
    assert.match(String(failedRelay.body), /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
  });
});
