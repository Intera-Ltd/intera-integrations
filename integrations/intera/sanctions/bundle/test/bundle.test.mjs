import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { afterEach, beforeEach, describe, it } from 'node:test';

const require = createRequire(import.meta.url);
const distBundle = require('../dist/index.js');
const {
  bundle,
  downloadText,
  decodeEntities,
  parseXml,
  LIST_MAX_STALE_MS,
  LIST_REFRESH_INTERVAL_MS,
  LIST_RETRY_INTERVAL_MS,
} = require('./dist/harness.cjs');

const SAMPLE_XML = `<?xml version="1.0" encoding="UTF-8"?>
<export generationDate="2026-08-05T00:00:00Z">
  <sanctionEntity logicalId="1001" euReferenceNumber="EU.1001.10" designationDate="2026-01-10">
    <subjectType code="enterprise" />
    <regulation programme="TEST" numberTitle="2026/100" regulationType="regulation" publicationDate="2026-01-12" entryIntoForceDate="2026-01-15">
      <publicationUrl>https://eur-lex.europa.eu/example</publicationUrl>
    </regulation>
    <nameAlias logicalId="2001" wholeName="Example Shipping Ltd" nameLanguage="EN" strong="true" />
    <identification identificationTypeCode="imo" number="9123456" />
  </sanctionEntity>
</export>`;

let calls;
let respond;
let seq = 0;
let fakeNow = null;
const realFetch = globalThis.fetch;
const realDateNow = Date.now;

const nextUrl = () => `https://sanctions.example.test/list-${++seq}.xml`;
const context = (config, extra = {}) => ({ userId: 'u1', roles: ['admin'], config, ...extra });
const euSource = () => bundle.dataSources.find((s) => s.id === 'eu_sanctions_list');
const imoSource = () => bundle.dataSources.find((s) => s.id === 'eu_sanctions_imo');

const MULTI_IMO_XML = `<?xml version="1.0" encoding="UTF-8"?>
<export generationDate="2026-08-05T00:00:00Z">
  <sanctionEntity logicalId="5001" euReferenceNumber="EU.5001.1" designationDate="2026-02-01">
    <subjectType code="enterprise" />
    <regulation programme="RUS" numberTitle="2026/200" entryIntoForceDate="2026-02-03" />
    <nameAlias logicalId="6001" wholeName="Fleet Holding LLC" strong="true" />
    <nameAlias logicalId="6002" wholeName="Fleet Holding" strong="false" />
    <identification identificationTypeCode="imo" number="9123456" />
    <identification identificationTypeCode="imo" number="IMO 9234567" />
    <identification identificationTypeCode="imo" number="9123456" />
    <identification identificationTypeCode="regnumber" number="777" />
    <remark>Shadow fleet operator</remark>
  </sanctionEntity>
  <sanctionEntity logicalId="5002" designationDate="2026-02-01">
    <subjectType code="person" />
    <nameAlias logicalId="6003" wholeName="No Imo Person" strong="true" />
  </sanctionEntity>
</export>`;

beforeEach(() => {
  calls = [];
  fakeNow = null;
  Date.now = () => (fakeNow === null ? realDateNow() : fakeNow);
  respond = () => new Response(SAMPLE_XML, { status: 200 });
  globalThis.fetch = async (url, init) => {
    calls.push({ url: String(url), init });
    return respond(String(url), init);
  };
});

afterEach(() => {
  globalThis.fetch = realFetch;
  Date.now = realDateNow;
});

describe('sanctions bundle contract', () => {
  it('exports manifest, eu_sanctions_list dataSource, getDataSources, and testConnection', () => {
    assert.deepEqual(distBundle.manifest, bundle.manifest);
    assert.equal(typeof distBundle.testConnection, 'function');
    assert.equal(bundle.manifest.id, 'intera-sanctions-integration');
    assert.equal(bundle.manifest.name, 'SanctionsCheck');
    assert.equal(bundle.manifest.version, '1.4.1');
    assert.equal(bundle.manifest.compatibility.integration_contract, 2);
    assert.deepEqual(bundle.getDataSources(), bundle.dataSources);
    assert.equal(typeof bundle.testConnection, 'function');
    assert.ok(euSource().fields.length > 10);
  });

  it('rejects non-https non-loopback, userinfo, fragment, or malformed eu_list_url while allowing loopback http', async () => {
    await assert.rejects(
      euSource().getData({}, context({ eu_list_url: 'file:///etc/passwd' })),
      /http\(s\) URL/,
    );
    await assert.rejects(
      euSource().getData({}, context({ eu_list_url: 'not-a-url' })),
      /not a valid URL/,
    );
    await assert.rejects(
      euSource().getData({}, context({ eu_list_url: 'http://example.com/list.xml' })),
      /must use https/,
    );
    await assert.rejects(
      euSource().getData({}, context({ eu_list_url: 'https://user:pass@example.com/list.xml' })),
      /userinfo/,
    );
    await assert.rejects(
      euSource().getData({}, context({ eu_list_url: 'https://example.com/list.xml#section' })),
      /fragment/,
    );
    assert.equal(calls.length, 0);

    const loopbackIpv4Rows = await euSource().getData(
      {},
      context({ eu_list_url: 'http://127.0.0.1:18080/eu-fsf.xml' }),
    );
    assert.equal(loopbackIpv4Rows.length, 1);

    const loopbackLocalhostRows = await euSource().getData(
      {},
      context({ eu_list_url: 'http://localhost:18080/eu-fsf.xml' }),
    );
    assert.equal(loopbackLocalhostRows.length, 1);

    const loopbackIpv6Rows = await euSource().getData(
      {},
      context({ eu_list_url: 'http://[::1]:18080/eu-fsf.xml' }),
    );
    assert.equal(loopbackIpv6Rows.length, 1);
    assert.equal(calls.length, 3);
  });

  it('downloads and parses EU sanctions XML and evaluates Query Contract 1.5.0 dateDiff and FieldRefValue', async () => {
    const url = nextUrl();
    const rows = await euSource().getData(
      {
        filter: {
          type: 'condition',
          field: 'regulation_in_force_on',
          operator: '>',
          value: { type: 'field', name: 'listed_on' },
        },
        expressions: [
          { alias: 'primary_name', expression: { type: 'field', field: 'primary_name' } },
          {
            alias: 'days_to_force',
            expression: {
              type: 'dateDiff',
              unit: 'day',
              start: { type: 'field', field: 'listed_on' },
              end: { type: 'field', field: 'regulation_in_force_on' },
            },
          },
        ],
        groupBy: ['primary_name'],
      },
      context({ eu_list_url: url }),
    );
    assert.deepEqual(rows, [{ primary_name: 'Example Shipping Ltd', days_to_force: 5 }]);
    assert.equal(calls.length, 1);
  });

  it('handles out-of-range numeric entities and UTF-16 surrogates in XML without throwing', async () => {
    assert.equal(decodeEntities('A&#x110000;B&#55296;C&#xDFFF;D&#x41;'), 'A\uFFFDB\uFFFDC\uFFFDD' + 'A');
    const parsed = parseXml('<root attr="&#x110000;-&#55296;">&#x110000;/&#55296;</root>');
    assert.equal(parsed.attributes.attr, '\uFFFD-\uFFFD');
    assert.equal(parsed.text, '\uFFFD/\uFFFD');

    respond = () =>
      new Response(
        `<?xml version="1.0" encoding="UTF-8"?>
<export generationDate="2026-08-05T00:00:00Z">
  <sanctionEntity logicalId="3001" designationDate="2026-01-10">
    <subjectType code="person" />
    <nameAlias logicalId="4001" wholeName="Entity &#x110000; &#55296; Name" strong="true" />
    <remark>Note &#x110000; and &#55296;</remark>
  </sanctionEntity>
</export>`,
        { status: 200 },
      );

    const rows = await euSource().getData({}, context({ eu_list_url: nextUrl() }));
    assert.equal(rows.length, 1);
    assert.equal(rows[0].name, 'Entity \uFFFD \uFFFD Name');
    assert.equal(rows[0].remark, 'Note \uFFFD and \uFFFD');
  });

  it('throws during retryAfter when cached list is older than LIST_MAX_STALE_MS without re-fetching', async () => {
    const url = nextUrl();
    fakeNow = 1_000_000;

    const initialRows = await euSource().getData({}, context({ eu_list_url: url }));
    assert.equal(initialRows.length, 1);
    assert.equal(calls.length, 1);

    // Within LIST_MAX_STALE_MS (2 days old), a failed refresh still serves the recent copy during backoff.
    fakeNow += 2 * LIST_REFRESH_INTERVAL_MS;
    const origWarn = console.warn;
    console.warn = () => {};
    try {
      respond = () => new Response('upstream outage', { status: 503 });
      const fallbackRows = await euSource().getData({}, context({ eu_list_url: url }));
      assert.equal(fallbackRows.length, 1);
      assert.equal(calls.length, 2);

      // Advance past LIST_MAX_STALE_MS (> 7 days since initial fetch) and past first retryAfter:
      // refresh fails again, and neither that call nor a subsequent call inside retryAfter may return stale rows.
      fakeNow = 1_000_000 + LIST_MAX_STALE_MS + 60_000;
      await assert.rejects(
        euSource().getData({}, context({ eu_list_url: url })),
        /HTTP 503/,
      );
      assert.equal(calls.length, 3);

      // During retryAfter backoff (e.g. 60 seconds later), must still throw and NOT issue another fetch.
      fakeNow += 60_000;
      await assert.rejects(
        euSource().getData({}, context({ eu_list_url: url })),
        /HTTP 503.*retry backoff active/,
      );
      assert.equal(calls.length, 3);
    } finally {
      console.warn = origWarn;
    }
  });

  it('backs off without re-downloading when initial download fails (list === null)', async () => {
    const url = nextUrl();
    fakeNow = 5_000_000;
    respond = () => new Response('bad gateway', { status: 502 });

    await assert.rejects(
      euSource().getData({}, context({ eu_list_url: url })),
      /HTTP 502/,
    );
    assert.equal(calls.length, 1);

    // Subsequent call within LIST_RETRY_INTERVAL_MS throws stored error immediately without calling fetch.
    fakeNow += 30_000;
    await assert.rejects(
      euSource().getData({}, context({ eu_list_url: url })),
      /HTTP 502.*retry backoff active/,
    );
    assert.equal(calls.length, 1);

    // Once retryAfter elapses, a fresh download is attempted and succeeds.
    fakeNow += LIST_RETRY_INTERVAL_MS;
    respond = () => new Response(SAMPLE_XML, { status: 200 });
    const rows = await euSource().getData({}, context({ eu_list_url: url }));
    assert.equal(rows.length, 1);
    assert.equal(calls.length, 2);
  });

  it('enforces max response byte cap while streaming XML downloads', async () => {
    const url = nextUrl();
    respond = () =>
      new Response('x'.repeat(2_048), {
        status: 200,
      });
    await assert.rejects(downloadText(url, 1_024), /exceeds the 1024-byte size limit/);
  });

  it('serves one eu_sanctions_imo row per subject and IMO number from the same download', async () => {
    respond = () => new Response(MULTI_IMO_XML, { status: 200 });
    const url = nextUrl();

    const rows = await imoSource().getData({ orderBy: [{ field: 'imo', direction: 'asc' }] }, context({ eu_list_url: url }));
    assert.deepEqual(
      rows.map((row) => [row.imo_id, row.imo, row.primary_name, row.regulation_in_force_on, row.remark]),
      [
        ['5001:9123456', '9123456', 'Fleet Holding LLC', '2026-02-03', 'Shadow fleet operator'],
        ['5001:9234567', '9234567', 'Fleet Holding LLC', '2026-02-03', 'Shadow fleet operator'],
      ],
    );

    const found = await imoSource().getData(
      { filter: { type: 'condition', field: 'imo', operator: 'IN', value: ['9234567', '1111111'] } },
      context({ eu_list_url: url }),
    );
    assert.deepEqual(found.map((row) => row.entity_id), ['5001']);

    const names = await euSource().getData({}, context({ eu_list_url: url }));
    assert.equal(names.length, 3);
    assert.equal(names[0].imo_numbers, '9123456; 9234567');
    assert.equal(calls.length, 1);

    const fieldNames = imoSource().fields.map((field) => field.name);
    assert.equal(imoSource().fields.find((field) => field.identity)?.name, 'imo_id');
    assert.ok(fieldNames.includes('regulation_in_force_on'));
    assert.equal(new Set(fieldNames).size, fieldNames.length);
  });

  it('supports testConnection happy path', async () => {
    const url = nextUrl();
    const fixture = (name) => readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8');
    respond = (requested) => {
      if (requested.includes('/sdn-')) return new Response(fixture('ofac-sdn-excerpt.xml'), { status: 200 });
      if (requested.includes('/uk-')) return new Response(fixture('uk-sanctions-list-excerpt.xml'), { status: 200 });
      return new Response(SAMPLE_XML, { status: 200 });
    };
    const res = await bundle.testConnection({
      config: {
        eu_list_url: url,
        ofac_list_url: `https://sanctions.example.test/sdn-${seq}.xml`,
        uk_list_url: `https://sanctions.example.test/uk-${seq}.xml`,
      },
      instanceId: null,
      instanceSlug: null,
    });
    assert.match(res.detail, /1 subjects, 1 names, 1 IMO numbers/);
  });

  it('rejects malformed XML and non-2xx HTTP responses cleanly', async () => {
    respond = () => new Response('<html>Error</html>', { status: 200 });
    await assert.rejects(euSource().getData({}, context({ eu_list_url: nextUrl() })), /not well-formed XML|expected <export>/);

    respond = () => new Response('unavailable', { status: 503 });
    await assert.rejects(euSource().getData({}, context({ eu_list_url: nextUrl() })), /HTTP 503/);
  });

  it('stops waiting when context.signal aborts', async () => {
    const controller = new AbortController();
    respond = () => new Promise(() => {});
    const pending = euSource().getData(
      {},
      context({ eu_list_url: nextUrl() }, { signal: controller.signal }),
    );
    controller.abort(new Error('request timed out'));
    await assert.rejects(pending, /request timed out/);
  });
});

describe('IPv4-only fallback when the host name does not resolve', () => {
  const dnsFailure = (code) => {
    const error = new TypeError('fetch failed');
    error.cause = Object.assign(new Error(`getaddrinfo ${code} list.example`), { code });
    return error;
  };

  const withServer = async (handler, run) => {
    const server = createServer(handler);
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address();
    try {
      await run(`http://127.0.0.1:${port}`);
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
  };

  it('downloads over IPv4 after EAI_AGAIN and follows a redirect', async () => {
    globalThis.fetch = async () => {
      throw dnsFailure('EAI_AGAIN');
    };
    await withServer(
      (req, res) => {
        if (req.url === '/start') {
          res.writeHead(302, { location: '/list.xml' });
          res.end();
          return;
        }
        res.writeHead(200, { 'content-type': 'application/xml' });
        res.end(SAMPLE_XML);
      },
      async (base) => {
        assert.equal(await downloadText(`${base}/start`), SAMPLE_XML);
      },
    );
  });

  it('keeps the size limit and the HTTP status check on the IPv4 path', async () => {
    globalThis.fetch = async () => {
      throw dnsFailure('ENOTFOUND');
    };
    await withServer(
      (req, res) => {
        if (req.url === '/big') {
          res.writeHead(200);
          res.end('x'.repeat(2_048));
          return;
        }
        res.writeHead(503);
        res.end();
      },
      async (base) => {
        await assert.rejects(downloadText(`${base}/big`, 1_024), /exceeds the 1024-byte size limit/);
        await assert.rejects(downloadText(`${base}/down`), /answered HTTP 503/);
      },
    );
  });

  it('does not retry other network errors', async () => {
    let attempts = 0;
    globalThis.fetch = async () => {
      attempts++;
      const error = new TypeError('fetch failed');
      error.cause = Object.assign(new Error('connect ECONNREFUSED'), { code: 'ECONNREFUSED' });
      throw error;
    };
    await assert.rejects(
      downloadText('http://127.0.0.1:9/list.xml'),
      /Could not download the sanctions list from 127\.0\.0\.1:9: fetch failed/,
    );
    assert.equal(attempts, 1);
  });
});
