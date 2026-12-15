import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { describe, it } from 'node:test';

const require = createRequire(import.meta.url);
const distBundle = require('../dist/index.js');
const {
  bundle,
  manifest,
  buildSlackMessagePayload,
  escapeAndTruncateMrkdwn,
  escapeSlackMrkdwn,
  truncateByCodePoints,
  createSlackTransport,
} = require('./dist/harness.cjs');

const TOKEN = 'xoxb-test-token-only';
const OTHER_TOKEN = 'xoxb-test-token-other';
const BASE = 'https://slack-api.test/api';
const SETTINGS = { bot_token: TOKEN, api_base_url: `${BASE}/` };
const USER_ID = 'U0123456789';
const OTHER_USER_ID = 'U0987654321';

/**
 * Slack Web API stub: returns answers in order, records every request, and
 * supports advancing a synthetic clock to verify total hook time budgets.
 */
function fakeApi(...answers) {
  const calls = [];
  const sleeps = [];
  let currentMs = 1_000_000;
  const deps = {
    fetch: (input, init) => {
      const url = String(input);
      calls.push({
        url,
        method: url.slice(url.lastIndexOf('/') + 1),
        headers: init?.headers ?? {},
        body: JSON.parse(String(init?.body ?? '{}')),
      });
      const answer = answers.shift();
      if (answer === undefined) throw new Error('Unexpected Slack API call');
      if (typeof answer.advanceMs === 'number') {
        currentMs += answer.advanceMs;
      }
      if (answer instanceof Error) return Promise.reject(answer);
      return Promise.resolve(
        new Response(
          typeof answer.body === 'string' ? answer.body : JSON.stringify(answer.body),
          {
            status: answer.status ?? 200,
            headers: {
              'content-type': 'application/json',
              ...(answer.headers ?? {}),
            },
          },
        ),
      );
    },
    sleep: (ms) => {
      sleeps.push(ms);
      currentMs += ms;
      return Promise.resolve();
    },
    now: () => currentMs,
  };
  return {
    hooks: createSlackTransport(deps),
    calls,
    sleeps,
    deps,
    advance: (ms) => {
      currentMs += ms;
    },
  };
}

const ok = (body, headers = {}, extra = {}) => ({
  status: 200,
  headers,
  body: { ok: true, ...body },
  ...extra,
});

const slackErr = (error, extra = {}, status = 200, headers = {}, opts = {}) => ({
  status,
  headers,
  body: { ok: false, error, ...extra },
  ...opts,
});

const rateLimited = (retryAfter, status = 429, extra = {}) => ({
  status,
  headers: retryAfter !== undefined ? { 'retry-after': String(retryAfter) } : {},
  body: { ok: false, error: 'ratelimited' },
  ...extra,
});

const AUTH_OK = {
  team: 'ACME Corporation',
  team_id: 'T123456789',
  user: 'intera_bot',
  user_id: 'U123456789',
  bot_id: 'B123456789',
};

const MESSAGE = {
  title: 'Metric is critical',
  text: 'Revenue <dropped> & *fell* below target <!channel>',
  link: 'https://intera.example.com/events/1?a=b&c=d',
  severity: 'critical',
};

describe('manifest and exports', () => {
  it('exports the runtime manifest, no data sources and the slack transport', () => {
    assert.deepEqual(distBundle.manifest, bundle.manifest);
    assert.equal(bundle.manifest.id, 'slack-transport');
    assert.equal(bundle.manifest.version, '1.0.1');
    assert.equal(bundle.manifest.compatibility.integration_contract, 2);
    assert.equal(bundle.manifest.iconFile, 'assets/icon.svg');
    assert.deepEqual(distBundle.dataSources, []);
    assert.deepEqual(distBundle.getDataSources(), []);
    assert.deepEqual(Object.keys(distBundle.messagingTransports), ['slack']);
    assert.equal(typeof distBundle.messagingTransports.slack.testTransport, 'function');
    assert.equal(typeof distBundle.messagingTransports.slack.sendMessage, 'function');
    assert.equal(distBundle.messagingTransports.slack.beginUserLink, undefined);
    assert.equal(distBundle.messagingTransports.slack.pollInbound, undefined);
  });

  it('declares bot_token, api_base_url, required slack_user_id and bilingual setup_guide', () => {
    const [provider] = manifest.messaging_transport_providers ?? [];
    assert.equal(provider.key, 'slack');
    assert.equal(typeof provider.description.en, 'string');
    assert.equal(typeof provider.description.ru, 'string');

    const token = provider.global_settings.find((field) => field.name === 'bot_token');
    assert.equal(token.kind, 'secret');
    assert.equal(token.required, true);
    assert.equal(typeof token.label.en, 'string');
    assert.equal(typeof token.label.ru, 'string');

    const address = provider.global_settings.find((field) => field.name === 'api_base_url');
    assert.equal(address.kind, 'string');
    assert.equal(address.defaultValue, 'https://slack.com/api');

    assert.equal(provider.user_settings.length, 1);
    assert.equal(provider.user_settings[0].name, 'slack_user_id');
    assert.equal(provider.user_settings[0].kind, 'string');
    assert.equal(provider.user_settings[0].required, true);
    assert.equal(typeof provider.user_settings[0].label.en, 'string');
    assert.equal(typeof provider.user_settings[0].label.ru, 'string');

    assert.equal(typeof manifest.setup_guide.en, 'string');
    assert.equal(typeof manifest.setup_guide.ru, 'string');
    assert.match(manifest.setup_guide.en, /```yaml/);
    assert.match(manifest.setup_guide.en, /display_information:/);
    assert.match(manifest.setup_guide.en, /chat:write/);
    assert.match(manifest.setup_guide.ru, /```yaml/);
    assert.match(manifest.setup_guide.ru, /messages_tab_read_only_enabled: true/);
    assert.match(manifest.setup_guide.ru, /im:write/);
  });
});

describe('testTransport', () => {
  it('calls auth.test, verifies scopes, and returns workspace and bot detail', async () => {
    const api = fakeApi(ok(AUTH_OK, { 'x-oauth-scopes': 'chat:write,im:write' }));
    assert.deepEqual(await api.hooks.testTransport({ globalSettings: SETTINGS }), {
      detail: 'Workspace «ACME Corporation» (T123456789), bot @intera_bot (U123456789)',
    });
    assert.equal(api.calls[0].url, `${BASE}/auth.test`);
    assert.equal(api.calls[0].headers.authorization, `Bearer ${TOKEN}`);
  });

  it('uses the official Slack API address when none is configured', async () => {
    const api = fakeApi(ok(AUTH_OK, { 'x-oauth-scopes': 'chat:write, im:write' }));
    await api.hooks.testTransport({ globalSettings: { bot_token: TOKEN } });
    assert.equal(api.calls[0].url, 'https://slack.com/api/auth.test');
  });

  it('passes when a proxy omits the x-oauth-scopes header', async () => {
    const api = fakeApi(ok(AUTH_OK));
    const result = await api.hooks.testTransport({ globalSettings: SETTINGS });
    assert.match(result.detail, /ACME Corporation/);
  });

  it('rejects missing or malformed tokens and non-https URLs before any API call', async () => {
    const api = fakeApi();
    const missing = await api.hooks.testTransport({ globalSettings: {} }).catch((e) => e);
    assert.equal(missing.reason, 'credentials_invalid');
    assert.match(missing.message, /required/);

    const badToken = await api.hooks
      .testTransport({ globalSettings: { bot_token: 'not-a-bot-token' } })
      .catch((e) => e);
    assert.equal(badToken.reason, 'credentials_invalid');
    assert.match(badToken.message, /xoxb-/);

    const httpUrl = await api.hooks
      .testTransport({ globalSettings: { bot_token: TOKEN, api_base_url: 'http://slack-api.test/api' } })
      .catch((e) => e);
    assert.equal(httpUrl.reason, 'address_invalid');
    assert.match(httpUrl.message, /https:\/\//);

    const ftpUrl = await api.hooks
      .testTransport({ globalSettings: { bot_token: TOKEN, api_base_url: 'ftp://x' } })
      .catch((e) => e);
    assert.equal(ftpUrl.reason, 'address_invalid');
    assert.match(ftpUrl.message, /https:\/\//);

    assert.equal(api.calls.length, 0);
  });

  it('rejects missing required bot scopes with reason missing_scope', async () => {
    const api = fakeApi(ok(AUTH_OK, { 'x-oauth-scopes': 'chat:write' }));
    const error = await api.hooks.testTransport({ globalSettings: SETTINGS }).catch((e) => e);
    assert.equal(error.reason, 'missing_scope');
    assert.match(error.message, /im:write/);
  });

  it('maps auth failures, 404, 429 and network errors to Core failure reason codes without leaking token', async () => {
    for (const code of ['invalid_auth', 'token_revoked', 'account_inactive']) {
      const api = fakeApi(slackErr(code));
      const error = await api.hooks.testTransport({ globalSettings: SETTINGS }).catch((e) => e);
      assert.equal(error.reason, 'credentials_rejected', code);
      assert.equal(error.message.includes(TOKEN), false);
    }

    const notFound = fakeApi({ status: 404, body: 'Not Found' });
    const notFoundErr = await notFound.hooks.testTransport({ globalSettings: SETTINGS }).catch((e) => e);
    assert.equal(notFoundErr.reason, 'not_found');

    const limited = fakeApi(rateLimited(60));
    const limitedErr = await limited.hooks.testTransport({ globalSettings: SETTINGS }).catch((e) => e);
    assert.equal(limitedErr.reason, 'rate_limited');
    assert.equal(limitedErr.retryAfterSec, 60);

    const down = fakeApi(new Error(`connect ECONNREFUSED ${BASE} ${TOKEN}`));
    const downErr = await down.hooks.testTransport({ globalSettings: SETTINGS }).catch((e) => e);
    assert.equal(downErr.reason, 'unreachable');
    assert.equal(downErr.message.includes(TOKEN), false);
  });
});

describe('sendMessage', () => {
  it('opens a DM, posts a Block Kit message and returns channel:ts as externalReference', async () => {
    const api = fakeApi(
      ok({ channel: { id: 'D123456789' } }),
      ok({ channel: 'D123456789', ts: '1796000000.000100' }),
    );
    const result = await api.hooks.sendMessage({
      globalSettings: SETTINGS,
      userSettings: { slack_user_id: USER_ID },
      message: MESSAGE,
    });
    assert.deepEqual(result, {
      ok: true,
      externalReference: 'D123456789:1796000000.000100',
    });
    assert.deepEqual(
      api.calls.map((c) => c.method),
      ['conversations.open', 'chat.postMessage'],
    );
    assert.deepEqual(api.calls[0].body, { users: USER_ID });
    assert.equal(api.calls[1].body.channel, 'D123456789');
    assert.equal(api.calls[1].body.text, '[CRITICAL] Metric is critical');
    assert.equal(api.calls[1].body.unfurl_links, false);
    assert.equal(api.calls[1].body.unfurl_media, false);
    assert.equal(api.calls[1].body.attachments[0].color, '#B42828');
  });

  it('reuses the cached DM channel for the same user and opens a new one when member ID or token changes', async () => {
    const api = fakeApi(
      ok({ channel: { id: 'D111' } }),
      ok({ channel: 'D111', ts: '1.0' }),
      ok({ channel: 'D111', ts: '2.0' }),
      ok({ channel: { id: 'D222' } }),
      ok({ channel: 'D222', ts: '3.0' }),
      ok({ channel: { id: 'D333' } }),
      ok({ channel: 'D333', ts: '4.0' }),
    );

    await api.hooks.sendMessage({
      globalSettings: SETTINGS,
      userSettings: { slack_user_id: USER_ID },
      message: MESSAGE,
    });
    await api.hooks.sendMessage({
      globalSettings: SETTINGS,
      userSettings: { slack_user_id: USER_ID },
      message: MESSAGE,
    });
    await api.hooks.sendMessage({
      globalSettings: SETTINGS,
      userSettings: { slack_user_id: OTHER_USER_ID },
      message: MESSAGE,
    });
    await api.hooks.sendMessage({
      globalSettings: { ...SETTINGS, bot_token: OTHER_TOKEN },
      userSettings: { slack_user_id: USER_ID },
      message: MESSAGE,
    });

    assert.deepEqual(
      api.calls.map((c) => c.method),
      [
        'conversations.open',
        'chat.postMessage',
        'chat.postMessage',
        'conversations.open',
        'chat.postMessage',
        'conversations.open',
        'chat.postMessage',
      ],
    );
  });

  it('re-opens the DM channel once when a cached channel returns channel_not_found', async () => {
    const api = fakeApi(
      ok({ channel: { id: 'D_OLD' } }),
      ok({ channel: 'D_OLD', ts: '1.0' }),
      slackErr('channel_not_found'),
      ok({ channel: { id: 'D_NEW' } }),
      ok({ channel: 'D_NEW', ts: '2.0' }),
    );

    const first = await api.hooks.sendMessage({
      globalSettings: SETTINGS,
      userSettings: { slack_user_id: USER_ID },
      message: MESSAGE,
    });
    assert.deepEqual(first, { ok: true, externalReference: 'D_OLD:1.0' });

    const second = await api.hooks.sendMessage({
      globalSettings: SETTINGS,
      userSettings: { slack_user_id: USER_ID },
      message: MESSAGE,
    });
    assert.deepEqual(second, { ok: true, externalReference: 'D_NEW:2.0' });
    assert.deepEqual(
      api.calls.map((c) => c.method),
      [
        'conversations.open',
        'chat.postMessage',
        'chat.postMessage',
        'conversations.open',
        'chat.postMessage',
      ],
    );
  });

  it('skips stale-channel re-open as temporary when remaining time budget is insufficient', async () => {
    const api = fakeApi(
      ok({ channel: { id: 'D_OLD' } }),
      ok({ channel: 'D_OLD', ts: '1.0' }),
      slackErr('channel_not_found', {}, 200, {}, { advanceMs: 22_000 }),
    );

    await api.hooks.sendMessage({
      globalSettings: SETTINGS,
      userSettings: { slack_user_id: USER_ID },
      message: MESSAGE,
    });

    const second = await api.hooks.sendMessage({
      globalSettings: SETTINGS,
      userSettings: { slack_user_id: USER_ID },
      message: MESSAGE,
    });
    assert.equal(second.ok, false);
    assert.equal(second.failure, 'temporary');
    assert.match(second.error, /time budget/);
    assert.equal(api.calls.length, 3);
  });

  it('rejects missing or malformed slack_user_id as recipient failure without calling Slack', async () => {
    const api = fakeApi();
    const missing = await api.hooks.sendMessage({
      globalSettings: SETTINGS,
      userSettings: {},
      message: MESSAGE,
    });
    assert.equal(missing.ok, false);
    assert.equal(missing.failure, 'recipient');

    const malformed = await api.hooks.sendMessage({
      globalSettings: SETTINGS,
      userSettings: { slack_user_id: '@john.doe' },
      message: MESSAGE,
    });
    assert.equal(malformed.ok, false);
    assert.equal(malformed.failure, 'recipient');
    assert.match(malformed.error, /Copy member ID/);
    assert.equal(api.calls.length, 0);
  });

  const cases = [
    ['invalid_auth', slackErr('invalid_auth'), /rejected the bot token/, 'permanent'],
    ['token_revoked', slackErr('token_revoked'), /revoked or expired/, 'permanent'],
    ['account_inactive', slackErr('account_inactive'), /inactive/, 'permanent'],
    ['missing_scope', slackErr('missing_scope', { needed: 'im:write' }), /im:write/, 'permanent'],
    ['http 404', { status: 404, body: 'Not Found' }, /not found/, 'permanent'],
    ['user_not_found', slackErr('user_not_found'), /not found/, 'recipient'],
    ['user_disabled', slackErr('user_disabled'), /direct message/, 'recipient'],
    ['channel_not_found', slackErr('channel_not_found'), /unavailable/, 'recipient'],
    ['http 500', { status: 500, body: 'Internal Error' }, /HTTP 500/, 'temporary'],
    ['non-json 200', { status: 200, body: '<html>oops</html>' }, /without a JSON body/, 'temporary'],
  ];

  for (const [label, answer, pattern, failure] of cases) {
    it(`classifies ${label} as ${failure}`, async () => {
      const api = fakeApi(answer);
      const result = await api.hooks.sendMessage({
        globalSettings: SETTINGS,
        userSettings: { slack_user_id: USER_ID },
        message: MESSAGE,
      });
      assert.equal(result.ok, false);
      assert.equal(result.failure, failure);
      assert.match(result.error, pattern);
      assert.equal(result.error.includes(TOKEN), false);
    });
  }

  it('retries short HTTP 429 within the 25 s budget and skips waits that will not fit', async () => {
    const short = fakeApi(
      rateLimited(2),
      ok({ channel: { id: 'D123' } }),
      rateLimited(1),
      ok({ channel: 'D123', ts: '9.9' }),
    );
    assert.deepEqual(
      await short.hooks.sendMessage({
        globalSettings: SETTINGS,
        userSettings: { slack_user_id: USER_ID },
        message: MESSAGE,
      }),
      { ok: true, externalReference: 'D123:9.9' },
    );
    assert.deepEqual(short.sleeps, [2000, 1000]);

    // First call already burned 18 s of the 25 s budget; an 8 s Retry-After would exceed it.
    const overBudget = fakeApi(
      ok({ channel: { id: 'D123' } }, {}, { advanceMs: 18_000 }),
      rateLimited(8),
    );
    const overResult = await overBudget.hooks.sendMessage({
      globalSettings: SETTINGS,
      userSettings: { slack_user_id: USER_ID },
      message: MESSAGE,
    });
    assert.deepEqual(overResult, {
      ok: false,
      error: 'Slack rate limit reached. Retry after 8 s.',
      failure: 'temporary',
    });
    assert.deepEqual(overBudget.sleeps, []);

    const long = fakeApi(rateLimited(60));
    const longResult = await long.hooks.sendMessage({
      globalSettings: SETTINGS,
      userSettings: { slack_user_id: USER_ID },
      message: MESSAGE,
    });
    assert.deepEqual(longResult, {
      ok: false,
      error: 'Slack rate limit reached. Retry after 60 s.',
      failure: 'temporary',
    });
    assert.deepEqual(long.sleeps, []);
  });
});

describe('format', () => {
  it('keeps only the escaped title in top-level text and puts body + link in the colored attachment without a duplicate header block', () => {
    const severities = [
      ['info', '#2850A0', 'INFO'],
      ['warning', '#D07800', 'WARNING'],
      ['critical', '#B42828', 'CRITICAL'],
    ];
    for (const [severity, color, label] of severities) {
      const payload = buildSlackMessagePayload('D1', {
        ...MESSAGE,
        title: 'Alert <https://evil|Open in INTERA> & <!channel>',
        severity,
      });
      assert.equal(
        payload.text,
        `[${label}] Alert &lt;https://evil|Open in INTERA&gt; &amp; &lt;!channel&gt;`,
      );
      assert.equal(payload.text.includes(MESSAGE.text), false);
      assert.equal(payload.text.includes(MESSAGE.link), false);

      assert.equal(payload.attachments[0].color, color);
      const blocks = payload.attachments[0].blocks;
      assert.equal(blocks.length, 2);
      assert.equal(
        blocks.some((b) => b.type === 'header'),
        false,
      );
      assert.equal(blocks[0].type, 'section');
      assert.equal(
        blocks[0].text.text,
        'Revenue &lt;dropped&gt; &amp; *fell* below target &lt;!channel&gt;',
      );
      assert.equal(blocks[1].type, 'context');
      assert.equal(
        blocks[1].elements[0].text,
        '<https://intera.example.com/events/1?a=b&amp;c=d|Open in INTERA>',
      );
      assert.equal(
        blocks.some((b) => b.type === 'actions'),
        false,
      );
    }
  });

  it('drops absent or non-http(s) links', () => {
    const noLink = buildSlackMessagePayload('D1', { ...MESSAGE, link: null });
    assert.equal(noLink.attachments[0].blocks.length, 1);
    assert.equal(noLink.attachments[0].blocks[0].type, 'section');

    const jsLink = buildSlackMessagePayload('D1', {
      ...MESSAGE,
      link: 'javascript:alert(1)',
    });
    assert.equal(jsLink.attachments[0].blocks.length, 1);
  });

  it('never splits escaped HTML entities or surrogate pairs when truncating', () => {
    assert.equal(escapeSlackMrkdwn('a & <b> > c'), 'a &amp; &lt;b&gt; &gt; c');

    // Without entity-aware truncation, cutting at 10 chars would leave "abcdefg&a…".
    const cutEntity = escapeAndTruncateMrkdwn('abcdefg&hi', 10);
    assert.equal(cutEntity, 'abcdefg…');
    assert.ok(cutEntity.length <= 10);

    const cutManyAmps = escapeAndTruncateMrkdwn('&'.repeat(50), 12);
    assert.equal(cutManyAmps, '&amp;&amp;…');
    assert.ok(cutManyAmps.length <= 12);

    const emojis = '🚀'.repeat(100);
    const cutEmoji = truncateByCodePoints(emojis, 21);
    assert.ok(cutEmoji.length <= 21);
    assert.equal(cutEmoji, `${'🚀'.repeat(10)}…`);

    const cutEscapedEmoji = escapeAndTruncateMrkdwn(`a&${'🚀'.repeat(20)}`, 10);
    assert.ok(cutEscapedEmoji.length <= 10);
    assert.equal(cutEscapedEmoji, 'a&amp;🚀…');
  });
});
