import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { describe, it } from 'node:test';

const require = createRequire(import.meta.url);
const distBundle = require('../dist/index.js');
const { bundle, manifest, botDisplayName, createTelegramTransport, formatMessage } = require('./dist/harness.cjs');

const TOKEN = '123456:AAbbCC_dd-EE';
const BASE = 'https://bot-api.test';
const SETTINGS = { bot_token: TOKEN, api_base_url: `${BASE}/` };
const NOW = Date.parse('2026-11-16T10:00:00.000Z');
const LINK_TOKEN = 'Abc_DEF-0123456789abcdefghijklmn';

/** Bot API stub: answers with the given answers in order and records the calls. */
function fakeApi(...answers) {
  const calls = [];
  const sleeps = [];
  const deps = {
    fetch: (input, init) => {
      const url = String(input);
      calls.push({
        url,
        method: url.slice(url.lastIndexOf('/') + 1),
        body: JSON.parse(String(init?.body ?? '{}')),
      });
      const answer = answers.shift();
      if (answer === undefined) throw new Error('Unexpected Bot API call');
      if (answer instanceof Error) return Promise.reject(answer);
      return Promise.resolve(
        new Response(typeof answer.body === 'string' ? answer.body : JSON.stringify(answer.body), {
          status: answer.status ?? 200,
          headers: { 'content-type': 'application/json' },
        }),
      );
    },
    sleep: (ms) => {
      sleeps.push(ms);
      return Promise.resolve();
    },
    now: () => NOW,
  };
  return { hooks: createTelegramTransport(deps), calls, sleeps, deps };
}

const ok = (result) => ({ body: { ok: true, result } });
const fail = (code, description, retryAfter) => ({
  status: code,
  body: {
    ok: false,
    error_code: code,
    description,
    ...(retryAfter !== undefined && { parameters: { retry_after: retryAfter } }),
  },
});
const methods = (api) => api.calls.map((call) => call.method);

const BOT = { id: 1, is_bot: true, username: 'intera_demo_bot' };

const MESSAGE = {
  title: 'Metric is critical',
  text: 'Revenue <b>dropped</b> & *fell* below_target',
  link: 'https://intera.example.com/events/1?a=b&c=d',
  severity: 'critical',
};

describe('manifest and exports', () => {
  it('exports the runtime manifest, no data sources and the telegram transport', () => {
    assert.deepEqual(distBundle.manifest, bundle.manifest);
    assert.equal(bundle.manifest.id, 'telegram-transport');
    assert.equal(bundle.manifest.version, '1.0.5');
    assert.equal(bundle.manifest.compatibility.integration_contract, 2);
    assert.equal(bundle.manifest.iconFile, 'assets/icon.svg');
    assert.deepEqual(distBundle.dataSources, []);
    assert.deepEqual(distBundle.getDataSources(), []);
    assert.deepEqual(Object.keys(distBundle.messagingTransports), ['telegram']);
    for (const hook of ['testTransport', 'sendMessage', 'beginUserLink', 'pollInbound']) {
      assert.equal(typeof distBundle.messagingTransports.telegram[hook], 'function', hook);
    }
  });

  it('declares the telegram provider with a secret token and a link step', () => {
    const [provider] = manifest.messaging_transport_providers ?? [];
    assert.equal(provider.key, 'telegram');
    const token = provider.global_settings.find((field) => field.name === 'bot_token');
    assert.equal(token.kind, 'secret');
    assert.equal(token.required, true);
    const address = provider.global_settings.find((field) => field.name === 'api_base_url');
    assert.equal(address.kind, 'string');
    assert.equal(provider.user_settings.length, 1);
    assert.equal(provider.user_settings[0].name, 'chat');
    assert.equal(provider.user_settings[0].kind, 'user_link');
    assert.equal(typeof manifest.setup_guide.en, 'string');
    assert.equal(typeof manifest.setup_guide.ru, 'string');
  });
});

describe('testTransport', () => {
  it('calls getMe at the configured address and names the bot', async () => {
    const api = fakeApi(ok(BOT));
    assert.deepEqual(await api.hooks.testTransport({ globalSettings: SETTINGS }), {
      detail: 'Bot @intera_demo_bot',
    });
    assert.equal(api.calls[0].url, `${BASE}/bot${TOKEN}/getMe`);
  });

  it('uses the official address when none is set', async () => {
    const api = fakeApi(ok(BOT));
    await api.hooks.testTransport({ globalSettings: { bot_token: TOKEN } });
    assert.equal(api.calls[0].url, `https://api.telegram.org/bot${TOKEN}/getMe`);
  });

  it('rejects a missing or malformed token and a bad address before any call', async () => {
    const api = fakeApi();
    await assert.rejects(api.hooks.testTransport({ globalSettings: {} }), /Bot token is required/);
    await assert.rejects(api.hooks.testTransport({ globalSettings: { bot_token: 'abc/../x' } }), /looks wrong/);
    await assert.rejects(
      api.hooks.testTransport({ globalSettings: { bot_token: TOKEN, api_base_url: 'ftp://x' } }),
      /http\(s\) URL/,
    );
    assert.equal(api.calls.length, 0);
  });

  it('explains a rejected token', async () => {
    const api = fakeApi(fail(401, 'Unauthorized'));
    await assert.rejects(api.hooks.testTransport({ globalSettings: SETTINGS }), {
      message: 'Telegram rejected the bot token. Copy it again from @BotFather.',
    });
  });

  it('reports an unreachable API without the token', async () => {
    const api = fakeApi(new Error(`connect ECONNREFUSED ${BASE}/bot${TOKEN}`));
    const error = await api.hooks.testTransport({ globalSettings: SETTINGS }).catch((reason) => reason);
    assert.match(error.message, /unreachable/);
    assert.equal(error.message.includes(TOKEN), false);
  });
});

describe('failure reason codes for Core to translate', () => {
  async function failureOf(answers, globalSettings = SETTINGS) {
    const api = fakeApi(...answers);
    return api.hooks.testTransport({ globalSettings }).then(
      () => {
        throw new Error('the test passed');
      },
      (error) => error,
    );
  }

  const cases = [
    ['a rejected token', [fail(401, 'Unauthorized')], 'credentials_rejected'],
    ['an unknown token or address', [fail(404, 'Not Found')], 'not_found'],
    ['an unreachable API', [new Error('ECONNREFUSED')], 'unreachable'],
    ['a webhook on the bot', [fail(409, "Conflict: can't use getUpdates while webhook is active")], 'webhook_set'],
    ['another reader of the bot', [fail(409, 'Conflict: terminated by other getUpdates request')], 'in_use'],
  ];
  for (const [name, answers, reason] of cases) {
    it(`marks ${name}`, async () => {
      assert.equal((await failureOf(answers)).reason, reason);
    });
  }

  it('marks bad settings before any call', async () => {
    assert.equal((await failureOf([], {})).reason, 'credentials_invalid');
    assert.equal((await failureOf([], { bot_token: 'abc/../x' })).reason, 'credentials_invalid');
    assert.equal((await failureOf([], { bot_token: TOKEN, api_base_url: 'ftp://x' })).reason, 'address_invalid');
  });

  it('passes the wait of a long rate limit', async () => {
    const error = await failureOf([fail(429, 'Too Many Requests', 3600)]);
    assert.equal(error.reason, 'rate_limited');
    assert.equal(error.retryAfterSec, 3600);
  });

  it('keeps the English text as the fallback and gives no code to others', async () => {
    const error = await failureOf([fail(400, 'Bad Request: odd')]);
    assert.equal(error.reason, undefined);
    assert.equal(error.retryAfterSec, undefined);
    assert.equal(error.message, 'Telegram rejected the request: Bad Request: odd');
  });

  it('marks link start failures too', async () => {
    const api = fakeApi(fail(401, 'Unauthorized'));
    const error = await api.hooks.beginUserLink({ globalSettings: SETTINGS, linkToken: LINK_TOKEN }).catch((e) => e);
    assert.equal(error.reason, 'credentials_rejected');
  });
});

describe('bot name after the connection test', () => {
  it('renames the bot to «INTERA · <company>» when the name differs', async () => {
    const api = fakeApi(ok(BOT), ok({ name: 'My bot' }), ok(true));
    assert.deepEqual(await api.hooks.testTransport({ globalSettings: SETTINGS, installationName: 'Acme' }), {
      detail: 'Bot @intera_demo_bot «INTERA · Acme»',
    });
    assert.deepEqual(methods(api), ['getMe', 'getMyName', 'setMyName']);
    assert.deepEqual(api.calls[2].body, { name: 'INTERA · Acme' });
  });

  it('does not call setMyName when the name is already right', async () => {
    const api = fakeApi(ok(BOT), ok({ name: 'INTERA · Acme' }));
    await api.hooks.testTransport({ globalSettings: SETTINGS, installationName: 'Acme' });
    assert.deepEqual(methods(api), ['getMe', 'getMyName']);
  });

  it('names the bot «INTERA» without a company', async () => {
    const api = fakeApi(ok(BOT), ok({ name: '' }), ok(true));
    await api.hooks.testTransport({ globalSettings: SETTINGS, installationName: null });
    assert.deepEqual(api.calls[2].body, { name: 'INTERA' });
  });

  it('leaves the name alone when Core sends no installation name', async () => {
    const api = fakeApi(ok(BOT));
    await api.hooks.testTransport({ globalSettings: SETTINGS });
    assert.equal(api.calls.length, 1);
  });

  it('keeps the test passed when Telegram refuses the rename', async () => {
    const api = fakeApi(ok(BOT), ok({ name: 'Old' }), fail(429, 'Too Many Requests: retry after 3600', 3600));
    const result = await api.hooks.testTransport({ globalSettings: SETTINGS, installationName: 'Acme' });
    assert.match(result.detail, /^Bot @intera_demo_bot; the bot name was not changed to «INTERA · Acme»: /);
    assert.equal(result.detail.includes(TOKEN), false);
    assert.deepEqual(api.sleeps, []);
  });

  it('skips the rename when getMe took most of the test budget', async () => {
    const api = fakeApi(ok(BOT));
    let calls = 0;
    // The first now() is the start of the test, the second one comes after getMe, 25 s later.
    const slowHooks = createTelegramTransport({
      fetch: api.deps.fetch,
      sleep: api.deps.sleep,
      now: () => NOW + (calls++ === 0 ? 0 : 25_000),
    });
    const result = await slowHooks.testTransport({ globalSettings: SETTINGS, installationName: 'Acme' });
    assert.match(result.detail, /too slowly/);
    assert.deepEqual(methods(api), ['getMe']);
  });

  it('shows the Telegram answer, not a delivery hint, when the rename is refused', async () => {
    const api = fakeApi(ok(BOT), ok({ name: 'Old' }), fail(403, 'Forbidden'));
    const result = await api.hooks.testTransport({ globalSettings: SETTINGS, installationName: 'Acme' });
    assert.match(result.detail, /Telegram setMyName failed: 403 Forbidden$/);
  });

  it('does not wait out a short 429 on rename', async () => {
    const api = fakeApi(ok(BOT), fail(429, 'Too Many Requests', 5));
    const result = await api.hooks.testTransport({ globalSettings: SETTINGS, installationName: 'Acme' });
    assert.deepEqual(api.sleeps, []);
    assert.match(result.detail, /was not changed/);
  });
});

describe('botDisplayName', () => {
  it('fits the Telegram limit of 64 characters', () => {
    const name = botDisplayName('Company '.repeat(20));
    assert.ok(name.length <= 64);
    assert.ok(name.startsWith('INTERA · Company'));
  });

  it('counts emoji in UTF-16 and never splits a surrogate pair', () => {
    const name = botDisplayName('😀'.repeat(40));
    assert.ok(name.length <= 64);
    assert.equal(name, `INTERA · ${'😀'.repeat(27)}`);
  });

  it('trims the company and falls back to INTERA', () => {
    assert.equal(botDisplayName('  Acme  '), 'INTERA · Acme');
    assert.equal(botDisplayName('   '), 'INTERA');
  });
});

describe('beginUserLink', () => {
  it('builds a deep link to the bot with the token as start parameter', async () => {
    const api = fakeApi(ok(BOT));
    assert.deepEqual(await api.hooks.beginUserLink({ globalSettings: SETTINGS, linkToken: LINK_TOKEN }), {
      url: `https://t.me/intera_demo_bot?start=${LINK_TOKEN}`,
      expiresAt: '2026-11-16T10:15:00.000Z',
    });
  });

  it('refuses a token Telegram would not accept as start parameter', async () => {
    const api = fakeApi();
    await assert.rejects(api.hooks.beginUserLink({ globalSettings: SETTINGS, linkToken: 'a b+c' }), /start parameter/);
    assert.equal(api.calls.length, 0);
  });
});

describe('pollInbound', () => {
  const start = (updateId, chatId, text, type = 'private') => ({
    update_id: updateId,
    message: { message_id: updateId, chat: { id: chatId, type }, text },
  });

  it('starts without offset and returns /start tokens with the chat id', async () => {
    const api = fakeApi(
      ok([
        start(40, 555, `/start ${LINK_TOKEN}`),
        start(41, 556, 'hello'),
        start(42, -100, `/start ${LINK_TOKEN}x`, 'group'),
        { update_id: 43 },
        start(44, 557, `/start@intera_demo_bot  token-2 `),
      ]),
    );
    const result = await api.hooks.pollInbound({ globalSettings: SETTINGS, cursor: null });
    assert.deepEqual(result, {
      linked: [
        { linkToken: LINK_TOKEN, userSettings: { chat_id: '555' } },
        { linkToken: 'token-2', userSettings: { chat_id: '557' } },
      ],
      cursor: '45',
    });
    assert.equal(api.calls[0].method, 'getUpdates');
    assert.deepEqual(api.calls[0].body, { timeout: 10, allowed_updates: ['message'] });
  });

  it('passes the cursor as offset and keeps it when nothing came', async () => {
    const api = fakeApi(ok([]));
    assert.deepEqual(await api.hooks.pollInbound({ globalSettings: SETTINGS, cursor: '45' }), {
      linked: [],
      cursor: '45',
    });
    assert.equal(api.calls[0].body.offset, 45);
  });

  it('ignores a cursor that is not an offset', async () => {
    const api = fakeApi(ok([]));
    await api.hooks.pollInbound({ globalSettings: SETTINGS, cursor: 'garbage' });
    assert.equal('offset' in api.calls[0].body, false);
  });

  it('explains a webhook or a second reader of the same bot', async () => {
    const webhook = fakeApi(fail(409, "Conflict: can't use getUpdates method while webhook is active"));
    await assert.rejects(webhook.hooks.pollInbound({ globalSettings: SETTINGS, cursor: null }), /webhook set/);
    const twice = fakeApi(fail(409, 'Conflict: terminated by other getUpdates request'));
    await assert.rejects(twice.hooks.pollInbound({ globalSettings: SETTINGS, cursor: null }), /its own bot/);
  });
});

describe('sendMessage', () => {
  it('sends plain text with the link and no parse mode', async () => {
    const api = fakeApi(ok({ message_id: 77, chat: { id: 555, type: 'private' } }));
    assert.deepEqual(
      await api.hooks.sendMessage({ globalSettings: SETTINGS, userSettings: { chat_id: '555' }, message: MESSAGE }),
      { ok: true, externalReference: '77' },
    );
    assert.equal(api.calls[0].method, 'sendMessage');
    assert.deepEqual(api.calls[0].body, {
      chat_id: '555',
      text: `${MESSAGE.title}\n\n${MESSAGE.text}\n\n${MESSAGE.link}`,
      link_preview_options: { is_disabled: true },
    });
    assert.equal('parse_mode' in api.calls[0].body, false);
  });

  it('refuses without a linked chat', async () => {
    const api = fakeApi();
    assert.deepEqual(await api.hooks.sendMessage({ globalSettings: SETTINGS, userSettings: {}, message: MESSAGE }), {
      ok: false,
      error: 'The Telegram account is not linked yet',
      failure: 'recipient',
    });
  });

  const refusals = [
    [fail(403, 'Forbidden: bot was blocked by the user'), /blocked the bot/, 'recipient'],
    [fail(403, 'Forbidden: user is deactivated'), /has been deleted/, 'recipient'],
    [fail(400, 'Bad Request: chat not found'), /chat not found\. Link/, 'recipient'],
    [fail(400, 'Bad Request: message text is empty'), /rejected the request: Bad Request/, 'temporary'],
    [fail(401, 'Unauthorized'), /rejected the bot token/, 'permanent'],
    [fail(404, 'Not Found'), /did not recognise/, 'permanent'],
    [fail(500, 'Internal Server Error'), /Telegram API error 500/, 'temporary'],
    [{ status: 502, body: 'not json' }, /without a JSON body/, 'temporary'],
  ];
  refusals.forEach(([answer, expected, failure], index) => {
    it(`maps a refusal to a clear error and its kind (${index})`, async () => {
      const api = fakeApi(answer);
      const result = await api.hooks.sendMessage({
        globalSettings: SETTINGS,
        userSettings: { chat_id: 555 },
        message: MESSAGE,
      });
      assert.equal(result.ok, false);
      assert.match(result.error, expected);
      assert.equal(result.failure, failure);
    });
  });

  it('waits retry_after on 429 and tries again', async () => {
    const api = fakeApi(
      fail(429, 'Too Many Requests: retry after 3', 3),
      fail(429, 'Too Many Requests: retry after 1', 1),
      ok({ message_id: 78 }),
    );
    assert.deepEqual(
      await api.hooks.sendMessage({ globalSettings: SETTINGS, userSettings: { chat_id: '555' }, message: MESSAGE }),
      { ok: true, externalReference: '78' },
    );
    assert.deepEqual(api.sleeps, [3000, 1000]);
    assert.equal(api.calls.length, 3);
  });

  it('gives up on a long or repeated 429 and says when to retry', async () => {
    const long = fakeApi(fail(429, 'Too Many Requests: retry after 60', 60));
    const longResult = await long.hooks.sendMessage({
      globalSettings: SETTINGS,
      userSettings: { chat_id: '555' },
      message: MESSAGE,
    });
    assert.deepEqual(longResult, {
      ok: false,
      error: 'Telegram rate limit reached. Retry after 60 s.',
      failure: 'temporary',
    });
    assert.deepEqual(long.sleeps, []);

    const repeated = fakeApi(
      fail(429, 'Too Many Requests', 2),
      fail(429, 'Too Many Requests', 2),
      fail(429, 'Too Many Requests', 2),
    );
    const repeatedResult = await repeated.hooks.sendMessage({
      globalSettings: SETTINGS,
      userSettings: { chat_id: '555' },
      message: MESSAGE,
    });
    assert.match(repeatedResult.error, /rate limit/);
    assert.deepEqual(repeated.sleeps, [2000, 2000]);
    assert.equal(repeated.calls.length, 3);
  });
});

describe('formatMessage', () => {
  it('drops an absent link', () => {
    assert.equal(formatMessage({ ...MESSAGE, link: null }), `${MESSAGE.title}\n\n${MESSAGE.text}`);
  });

  it('shortens a long text but keeps the whole link', () => {
    const text = formatMessage({ ...MESSAGE, text: 'x'.repeat(5000) });
    assert.equal(text.length, 4096);
    assert.ok(text.endsWith(`…\n\n${MESSAGE.link}`));
  });
});
