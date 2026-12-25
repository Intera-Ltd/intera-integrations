import assert from 'node:assert/strict';
import net from 'node:net';
import { createRequire } from 'node:module';
import { after, before, describe, test } from 'node:test';
import { startMockSmtpServer } from './mock-smtp-server.mjs';
import { createTestPki } from './test-certs.mjs';

const require = createRequire(import.meta.url);
const builtBundle = require('../dist/index.js');
const harness = require('./dist/harness.cjs');

let pki;

before(() => {
  pki = createTestPki();
});

function baseGlobalSettings(overrides = {}) {
  return {
    smtp_host: '127.0.0.1',
    smtp_port: 587,
    smtp_security: 'starttls',
    smtp_auth_type: 'password',
    smtp_username: 'notify@example.test',
    smtp_password: 'super-secret-smtp-password',
    from_email: 'notify@example.test',
    from_name: 'INTERA Notifications',
    subject_prefix: '[INTERA]',
    ...overrides,
  };
}

function sampleMessage(overrides = {}) {
  return {
    title: 'Integration failure',
    text: 'Business Central datasource has stopped responding.\n\nPlease review the status in INTERA.',
    link: 'https://intera.example.test/integrations/bc',
    severity: 'critical',
    ...overrides,
  };
}

/** Extracts headers and decoded UTF-8 text/plain + text/html parts from raw RFC 5322 email. */
function parseMultipartEmail(raw) {
  const normalized = raw.replace(/\r\n/g, '\n');
  const sepIndex = normalized.indexOf('\n\n');
  assert.notEqual(sepIndex, -1, 'email must have header/body separator');
  const rawHeaders = normalized.slice(0, sepIndex);
  const body = normalized.slice(sepIndex + 2);

  // Unfold RFC 5322 folded headers (`\n ` or `\n\t`)
  const unfoldedLines = rawHeaders.replace(/\n[ \t]+/g, ' ').split('\n');
  const headers = new Map();
  for (const line of unfoldedLines) {
    const colon = line.indexOf(':');
    assert.notEqual(colon, -1, `malformed header line: ${line}`);
    const name = line.slice(0, colon).trim().toLowerCase();
    const value = line.slice(colon + 1).trim();
    const existing = headers.get(name);
    headers.set(name, existing ? [...existing, value] : [value]);
  }

  const contentType = headers.get('content-type')?.[0] ?? '';
  const boundaryMatch = /boundary="([^"]+)"/.exec(contentType);
  assert.ok(boundaryMatch, 'Content-Type must declare a multipart boundary');
  const boundary = boundaryMatch[1];

  const segments = body.split(`--${boundary}`);
  let plainText = null;
  let html = null;

  for (const seg of segments) {
    const trimmed = seg.trim();
    if (trimmed === '' || trimmed === '--') continue;
    const partSep = trimmed.indexOf('\n\n');
    if (partSep === -1) continue;
    const partHeader = trimmed.slice(0, partSep).toLowerCase();
    const partBody = trimmed.slice(partSep + 2).replace(/\s+/g, '');
    const decoded = Buffer.from(partBody, 'base64').toString('utf8');
    if (partHeader.includes('text/plain')) {
      plainText = decoded;
    } else if (partHeader.includes('text/html')) {
      html = decoded;
    }
  }

  return { headers, rawHeaders, plainText, html };
}

/** Decodes RFC 2047 UTF-8 Base64 encoded-words in an unfolded header value. */
function decodeRfc2047(value) {
  // Remove linear whitespace between adjacent encoded-words per RFC 2047 §6.2
  const joined = value.replace(/\?=\s+=\?/g, '?==?');
  return joined.replace(/=\?UTF-8\?B\?([A-Za-z0-9+/=]+)\?=/gi, (_, b64) =>
    Buffer.from(b64, 'base64').toString('utf8'),
  );
}

describe('Bundle contract and manifest', () => {
  test('exports manifest, empty dataSources, and messagingTransports.email without user_link hooks', () => {
    assert.equal(builtBundle.manifest.id, 'email-transport');
    assert.equal(builtBundle.manifest.name, 'Email (SMTP)');
    assert.equal(builtBundle.manifest.version, '1.1.0');
    assert.equal(builtBundle.manifest.compatibility.integration_contract, 2);
    assert.deepEqual(builtBundle.dataSources, []);
    assert.deepEqual(builtBundle.getDataSources(), []);

    assert.ok(builtBundle.messagingTransports?.email);
    assert.equal(
      typeof builtBundle.messagingTransports.email.testTransport,
      'function',
    );
    assert.equal(
      typeof builtBundle.messagingTransports.email.sendMessage,
      'function',
    );
    assert.equal(builtBundle.messagingTransports.email.beginUserLink, undefined);
    assert.equal(builtBundle.messagingTransports.email.pollInbound, undefined);
  });

  test('declares visibleWhen, optionLabels, localized setup_guide, and zero POP3 references', () => {
    const provider = builtBundle.manifest.messaging_transport_providers?.[0];
    assert.ok(provider);
    assert.equal(provider.key, 'email');
    assert.equal(provider.name, 'Email (SMTP)');

    const globalByName = new Map(
      provider.global_settings.map((field) => [field.name, field]),
    );
    assert.equal(globalByName.get('smtp_port').kind, 'number');
    assert.equal(globalByName.get('smtp_port').defaultValue, 587);
    assert.deepEqual(globalByName.get('smtp_security').options, [
      'starttls',
      'tls',
    ]);
    assert.ok(globalByName.get('smtp_security').optionLabels?.starttls?.ru);
    assert.deepEqual(globalByName.get('smtp_auth_type').options, [
      'password',
      'none',
    ]);
    assert.deepEqual(globalByName.get('smtp_username').visibleWhen, {
      field: 'smtp_auth_type',
      equals: ['password'],
    });
    assert.deepEqual(globalByName.get('smtp_password').visibleWhen, {
      field: 'smtp_auth_type',
      equals: ['password'],
    });
    assert.equal(globalByName.get('smtp_password').kind, 'secret');

    for (const name of ['from_name', 'reply_to', 'subject_prefix']) {
      assert.equal(globalByName.get(name).advanced, true, name);
    }
    for (const name of ['smtp_host', 'smtp_username', 'from_email']) {
      assert.equal(globalByName.get(name).advanced, undefined, name);
    }

    assert.deepEqual(
      provider.presets.map((preset) => preset.key),
      ['microsoft-365', 'google-workspace', 'zoho-mail', 'amazon-ses'],
    );
    for (const preset of provider.presets) {
      assert.ok(preset.description?.ru, preset.key);
      for (const [name, value] of Object.entries(preset.values)) {
        const field = globalByName.get(name);
        assert.ok(field, `${preset.key}.${name}`);
        assert.notEqual(field.kind, 'secret');
        if (field.kind === 'enum') assert.ok(field.options.includes(value));
        else assert.equal(typeof value, field.kind);
      }
    }
    const presetsByKey = new Map(
      provider.presets.map((preset) => [preset.key, preset]),
    );
    assert.deepEqual(presetsByKey.get('microsoft-365').values, {
      smtp_host: 'smtp.office365.com',
      smtp_port: 587,
      smtp_security: 'starttls',
      smtp_auth_type: 'password',
    });
    assert.deepEqual(presetsByKey.get('google-workspace').values, {
      smtp_host: 'smtp.gmail.com',
      smtp_port: 587,
      smtp_security: 'starttls',
      smtp_auth_type: 'password',
    });
    // Presets without smtp_host must stay on field defaults so Core's
    // matchingPreset() does not falsely classify custom SMTP servers as them.
    for (const key of ['zoho-mail', 'amazon-ses']) {
      const preset = presetsByKey.get(key);
      assert.equal(preset.values.smtp_host, undefined, key);
      for (const [name, value] of Object.entries(preset.values)) {
        assert.equal(
          value,
          globalByName.get(name).defaultValue,
          `${key}.${name} must match field default when smtp_host is omitted`,
        );
      }
    }

    const userByName = new Map(
      provider.user_settings.map((field) => [field.name, field]),
    );
    assert.equal(userByName.get('use_profile_email').kind, 'boolean');
    assert.equal(userByName.get('use_profile_email').defaultValue, true);
    assert.equal(userByName.get('email_address').kind, 'string');
    assert.equal(userByName.get('email_address').required, true);
    assert.deepEqual(userByName.get('email_address').visibleWhen, {
      field: 'use_profile_email',
      equals: [false],
    });

    const guide = builtBundle.manifest.setup_guide;
    assert.equal(typeof guide?.en, 'string');
    assert.equal(typeof guide?.ru, 'string');
    assert.doesNotMatch(guide.en, /pop3/i);
    assert.doesNotMatch(guide.ru, /pop3/i);
    assert.doesNotMatch(JSON.stringify(builtBundle.manifest), /pop3/i);
  });
});

describe('SMTP transport over STARTTLS and Implicit TLS', () => {
  test('STARTTLS + AUTH PLAIN: testTransport verifies without sending mail; sendMessage delivers MIME email', async () => {
    const server = await startMockSmtpServer({
      mode: 'starttls',
      tls: pki.validServer,
      authMechanisms: ['PLAIN', 'LOGIN'],
      validCredentials: {
        username: 'notify@example.test',
        password: 'super-secret-smtp-password',
      },
    });
    try {
      const transport = harness.createEmailTransport({
        now: () => Date.UTC(2026, 11, 23, 18, 30, 0),
        hostname: () => 'intera-worker',
        tlsOptions: { ca: pki.caCertPem },
      });
      const globalSettings = baseGlobalSettings({
        smtp_port: server.port,
        smtp_security: 'starttls',
        reply_to: 'support@example.test',
      });

      const testRes = await transport.testTransport({ globalSettings });
      assert.match(testRes.detail, /STARTTLS/);
      assert.match(testRes.detail, /AUTH PLAIN/);
      assert.doesNotMatch(testRes.detail, /super-secret-smtp-password/);

      assert.equal(server.sessions.length, 1);
      assert.equal(server.sessions[0].tlsNegotiated, true);
      assert.equal(server.sessions[0].authMechanism, 'PLAIN');
      assert.equal(server.sessions[0].mailFrom, null);
      assert.equal(server.sessions[0].rawData, null);
      // Verify RFC 3207 second EHLO was sent after STARTTLS using the local
      // socket address literal rather than impersonating the sender domain.
      const ehloCommands = server.sessions[0].commands.filter((c) =>
        c.startsWith('EHLO '),
      );
      assert.deepEqual(ehloCommands, ['EHLO [127.0.0.1]', 'EHLO [127.0.0.1]']);

      const sendRes = await transport.sendMessage({
        globalSettings,
        userSettings: {},
        recipient: { email: 'alice@example.test' },
        message: sampleMessage(),
      });
      assert.equal(sendRes.ok, true);
      assert.match(sendRes.externalReference, /^<[^@\s]+@example\.test>$/);

      assert.equal(server.sessions.length, 2);
      const delivery = server.sessions[1];
      assert.equal(delivery.tlsNegotiated, true);
      assert.equal(delivery.mailFrom, 'notify@example.test');
      assert.deepEqual(delivery.rcptTo, ['alice@example.test']);

      const parsed = parseMultipartEmail(delivery.rawData);
      assert.equal(
        parsed.headers.get('from')[0],
        'INTERA Notifications <notify@example.test>',
      );
      assert.equal(parsed.headers.get('to')[0], '<alice@example.test>');
      assert.equal(parsed.headers.get('reply-to')[0], '<support@example.test>');
      assert.equal(
        parsed.headers.get('subject')[0],
        '[INTERA] [CRITICAL] Integration failure',
      );
      assert.equal(
        parsed.headers.get('date')[0],
        'Wed, 23 Dec 2026 18:30:00 +0000',
      );
      assert.equal(parsed.headers.get('message-id')[0], sendRes.externalReference);
      assert.equal(parsed.headers.get('mime-version')[0], '1.0');
      assert.equal(parsed.headers.get('auto-submitted')[0], 'auto-generated');
      assert.equal(parsed.headers.get('x-intera-severity')[0], 'critical');

      assert.match(parsed.plainText, /\[CRITICAL\] Integration failure/);
      assert.match(
        parsed.plainText,
        /Open in INTERA: https:\/\/intera\.example\.test\/integrations\/bc/,
      );
      assert.match(parsed.html, /CRITICAL NOTIFICATION/);
      assert.match(parsed.html, /Open in INTERA/);
      assert.match(
        parsed.html,
        /href="https:\/\/intera\.example\.test\/integrations\/bc"/,
      );
      // reply_to is set, so neither body should tell the recipient not to reply.
      assert.doesNotMatch(parsed.plainText, /Please do not reply/i);
      assert.doesNotMatch(parsed.html, /Please do not reply/i);
    } finally {
      await server.close();
    }
  });

  test('Implicit TLS (port 465 mode) + AUTH LOGIN auto-negotiation', async () => {
    const server = await startMockSmtpServer({
      mode: 'tls',
      tls: pki.validServer,
      authMechanisms: ['LOGIN'],
      validCredentials: {
        username: 'notify@example.test',
        password: 'login-secret-465',
      },
    });
    try {
      const transport = harness.createEmailTransport({
        now: () => Date.now(),
        tlsOptions: { ca: pki.caCertPem },
      });
      const globalSettings = baseGlobalSettings({
        smtp_port: server.port,
        smtp_security: 'tls',
        smtp_password: 'login-secret-465',
      });

      const testRes = await transport.testTransport({ globalSettings });
      assert.match(testRes.detail, /Implicit TLS/);
      assert.match(testRes.detail, /AUTH LOGIN/);
      assert.equal(server.sessions[0].authMechanism, 'LOGIN');

      const sendRes = await transport.sendMessage({
        globalSettings,
        userSettings: { use_profile_email: true },
        recipient: { email: 'bob@example.test' },
        message: sampleMessage({
          title: 'Daily reconciliation completed',
          severity: 'info',
          link: null,
        }),
      });
      assert.equal(sendRes.ok, true);
      assert.equal(server.sessions[1].authMechanism, 'LOGIN');
      const parsed = parseMultipartEmail(server.sessions[1].rawData);
      assert.equal(parsed.headers.get('reply-to'), undefined);
      assert.doesNotMatch(parsed.html, /Open in INTERA/);
      assert.doesNotMatch(parsed.plainText, /Open in INTERA/);
    } finally {
      await server.close();
    }
  });

  test('AUTH none (trusted TLS relay) works without username or password', async () => {
    const server = await startMockSmtpServer({
      mode: 'starttls',
      tls: pki.validServer,
      authMechanisms: [],
    });
    try {
      const transport = harness.createEmailTransport({
        now: () => Date.now(),
        tlsOptions: { ca: pki.caCertPem },
      });
      const globalSettings = {
        smtp_host: '127.0.0.1',
        smtp_port: server.port,
        smtp_security: 'starttls',
        smtp_auth_type: 'none',
        from_email: 'relay@example.test',
      };

      const testRes = await transport.testTransport({ globalSettings });
      assert.match(testRes.detail, /no auth/);
      assert.equal(server.sessions[0].authMechanism, null);

      const sendRes = await transport.sendMessage({
        globalSettings,
        userSettings: {},
        recipient: { email: 'ops@example.test' },
        message: sampleMessage({ severity: 'warning', title: 'Overdue invoices' }),
      });
      assert.equal(sendRes.ok, true);
      const parsed = parseMultipartEmail(server.sessions[1].rawData);
      assert.equal(parsed.headers.get('from')[0], '<relay@example.test>');
      assert.equal(
        parsed.headers.get('subject')[0],
        '[WARNING] Overdue invoices',
      );
    } finally {
      await server.close();
    }
  });

  test('DNS hostname (localhost) sends TLS SNI and validates DNS SAN over STARTTLS', async () => {
    const server = await startMockSmtpServer({
      mode: 'starttls',
      tls: pki.validServer,
      authMechanisms: [],
    });
    try {
      const transport = harness.createEmailTransport({
        now: () => Date.now(),
        tlsOptions: { ca: pki.caCertPem },
      });
      const res = await transport.testTransport({
        globalSettings: baseGlobalSettings({
          smtp_host: 'localhost',
          smtp_port: server.port,
          smtp_auth_type: 'none',
        }),
      });
      assert.match(res.detail, /SMTP localhost:/);
    } finally {
      await server.close();
    }
  });

  test('Password auth against server advertising no AUTH or only XOAUTH2 -> credentials_rejected / permanent', async () => {
    const noAuthServer = await startMockSmtpServer({
      mode: 'starttls',
      tls: pki.validServer,
      authMechanisms: [],
    });
    const xoauthServer = await startMockSmtpServer({
      mode: 'starttls',
      tls: pki.validServer,
      authMechanisms: ['XOAUTH2'],
    });
    try {
      const transport = harness.createEmailTransport({
        now: () => Date.now(),
        tlsOptions: { ca: pki.caCertPem },
      });

      await assert.rejects(
        () =>
          transport.testTransport({
            globalSettings: baseGlobalSettings({ smtp_port: noAuthServer.port }),
          }),
        (err) => err.reason === 'credentials_rejected',
      );

      const xoauthRes = await transport.sendMessage({
        globalSettings: baseGlobalSettings({ smtp_port: xoauthServer.port }),
        userSettings: {},
        recipient: { email: 'user@example.test' },
        message: sampleMessage(),
      });
      assert.equal(xoauthRes.ok, false);
      assert.equal(xoauthRes.failure, 'permanent');
      assert.match(xoauthRes.error, /XOAUTH2/);
    } finally {
      await noAuthServer.close();
      await xoauthServer.close();
    }
  });
});

describe('TLS enforcement and certificate verification', () => {
  test('refuses connection without plaintext fallback when server does not advertise STARTTLS', async () => {
    const server = await startMockSmtpServer({
      mode: 'plain',
      advertiseStarttls: false,
    });
    try {
      const transport = harness.createEmailTransport({
        now: () => Date.now(),
        tlsOptions: { ca: pki.caCertPem },
      });
      const globalSettings = baseGlobalSettings({
        smtp_port: server.port,
        smtp_security: 'starttls',
      });

      await assert.rejects(
        () => transport.testTransport({ globalSettings }),
        (err) => err.reason === 'tls_error' && /STARTTLS/i.test(err.message),
      );
      const sendRes = await transport.sendMessage({
        globalSettings,
        userSettings: {},
        recipient: { email: 'user@example.test' },
        message: sampleMessage(),
      });
      assert.equal(sendRes.ok, false);
      assert.equal(sendRes.failure, 'permanent');
      // Ensure credentials and mail commands were NEVER sent in plaintext
      for (const session of server.sessions) {
        assert.equal(session.authMechanism, null);
        assert.equal(session.mailFrom, null);
        assert.equal(
          session.commands.some((c) => c.startsWith('AUTH')),
          false,
        );
      }
    } finally {
      await server.close();
    }
  });

  test('fails with tls_error / permanent when server rejects STARTTLS command', async () => {
    const server = await startMockSmtpServer({
      mode: 'starttls',
      tls: pki.validServer,
      starttlsReply: '454 4.7.0 TLS not available due to temporary reason',
    });
    try {
      const transport = harness.createEmailTransport({
        now: () => Date.now(),
        tlsOptions: { ca: pki.caCertPem },
      });
      const globalSettings = baseGlobalSettings({ smtp_port: server.port });

      await assert.rejects(
        () => transport.testTransport({ globalSettings }),
        (err) => err.reason === 'tls_error',
      );
      const sendRes = await transport.sendMessage({
        globalSettings,
        userSettings: {},
        recipient: { email: 'user@example.test' },
        message: sampleMessage(),
      });
      assert.equal(sendRes.ok, false);
      assert.equal(sendRes.failure, 'permanent');
    } finally {
      await server.close();
    }
  });

  test('rejects pipelined plaintext bytes after 220 STARTTLS (CVE-2011-0411)', async () => {
    const server = await startMockSmtpServer({
      mode: 'starttls',
      tls: pki.validServer,
      pipelinedAfterStarttls: '250 injected-plaintext-line\r\n',
    });
    try {
      const transport = harness.createEmailTransport({
        now: () => Date.now(),
        tlsOptions: { ca: pki.caCertPem },
      });
      const globalSettings = baseGlobalSettings({ smtp_port: server.port });

      await assert.rejects(
        () => transport.testTransport({ globalSettings }),
        (err) =>
          err.reason === 'tls_error' && /unexpected plaintext/i.test(err.message),
      );
    } finally {
      await server.close();
    }
  });

  test('rejects untrusted self-signed certificate with tls_error / permanent', async () => {
    const server = await startMockSmtpServer({
      mode: 'tls',
      tls: pki.untrustedServer,
    });
    try {
      const transport = harness.createEmailTransport({
        now: () => Date.now(),
        tlsOptions: { ca: pki.caCertPem },
      });
      const globalSettings = baseGlobalSettings({
        smtp_port: server.port,
        smtp_security: 'tls',
      });

      await assert.rejects(
        () => transport.testTransport({ globalSettings }),
        (err) => err.reason === 'tls_error',
      );
      const sendRes = await transport.sendMessage({
        globalSettings,
        userSettings: {},
        recipient: { email: 'user@example.test' },
        message: sampleMessage(),
      });
      assert.equal(sendRes.ok, false);
      assert.equal(sendRes.failure, 'permanent');
    } finally {
      await server.close();
    }
  });

  test('rejects certificate with mismatched hostname/IP SAN over STARTTLS', async () => {
    const server = await startMockSmtpServer({
      mode: 'starttls',
      tls: pki.wrongHostServer,
    });
    try {
      const transport = harness.createEmailTransport({
        now: () => Date.now(),
        tlsOptions: { ca: pki.caCertPem },
      });
      const globalSettings = baseGlobalSettings({
        smtp_host: '127.0.0.1',
        smtp_port: server.port,
        smtp_security: 'starttls',
      });

      await assert.rejects(
        () => transport.testTransport({ globalSettings }),
        (err) => err.reason === 'tls_error',
      );
    } finally {
      await server.close();
    }
  });

  test('rejects expired certificate signed by trusted CA', async () => {
    const server = await startMockSmtpServer({
      mode: 'tls',
      tls: pki.expiredServer,
    });
    try {
      const transport = harness.createEmailTransport({
        now: () => Date.now(),
        tlsOptions: { ca: pki.caCertPem },
      });
      const globalSettings = baseGlobalSettings({
        smtp_port: server.port,
        smtp_security: 'tls',
      });

      await assert.rejects(
        () => transport.testTransport({ globalSettings }),
        (err) => err.reason === 'tls_error',
      );
    } finally {
      await server.close();
    }
  });

  test('Implicit TLS against a plaintext/STARTTLS port fails with tls_error and port hint', async () => {
    const server = await startMockSmtpServer({
      mode: 'starttls',
      tls: pki.validServer,
    });
    try {
      const transport = harness.createEmailTransport({
        now: () => Date.now(),
        tlsOptions: { ca: pki.caCertPem },
      });
      const globalSettings = baseGlobalSettings({
        smtp_port: server.port,
        smtp_security: 'tls',
      });

      await assert.rejects(
        () => transport.testTransport({ globalSettings }),
        (err) => err.reason === 'tls_error' && /587/.test(err.message),
      );
    } finally {
      await server.close();
    }
  });
});

describe('SMTP error classification and secret redaction', () => {
  test('535 AUTH failure -> credentials_rejected / permanent, and redacts echoed password', async () => {
    const secret = 'VerySecret#Pass99!';
    const server = await startMockSmtpServer({
      mode: 'starttls',
      tls: pki.validServer,
      validCredentials: { username: 'notify@example.test', password: 'other' },
      authFailReply: (_u, pass, rawB64) =>
        `535 5.7.8 Bad password ${pass} token ${rawB64}`,
    });
    try {
      const transport = harness.createEmailTransport({
        now: () => Date.now(),
        tlsOptions: { ca: pki.caCertPem },
      });
      const globalSettings = baseGlobalSettings({
        smtp_port: server.port,
        smtp_password: secret,
      });

      await assert.rejects(
        () => transport.testTransport({ globalSettings }),
        (err) =>
          err.reason === 'credentials_rejected' &&
          !err.message.includes(secret) &&
          err.message.includes('[REDACTED]'),
      );

      const sendRes = await transport.sendMessage({
        globalSettings,
        userSettings: {},
        recipient: { email: 'user@example.test' },
        message: sampleMessage(),
      });
      assert.equal(sendRes.ok, false);
      assert.equal(sendRes.failure, 'permanent');
      assert.equal(sendRes.error.includes(secret), false);
    } finally {
      await server.close();
    }
  });

  test('550 on MAIL FROM -> permanent, whereas 550 / 553 on RCPT TO -> recipient', async () => {
    const mailFromServer = await startMockSmtpServer({
      mode: 'starttls',
      tls: pki.validServer,
      authMechanisms: [],
      onMailFrom: () => '550 5.7.1 Client not allowed to send as this sender',
    });
    const rcptServer = await startMockSmtpServer({
      mode: 'starttls',
      tls: pki.validServer,
      authMechanisms: [],
      onRcptTo: (addr) =>
        addr.startsWith('bad-syntax')
          ? '553 5.1.3 Invalid mailbox syntax'
          : '550 5.1.1 User unknown',
    });
    try {
      const transport = harness.createEmailTransport({
        now: () => Date.now(),
        tlsOptions: { ca: pki.caCertPem },
      });

      const mailFromRes = await transport.sendMessage({
        globalSettings: baseGlobalSettings({
          smtp_port: mailFromServer.port,
          smtp_auth_type: 'none',
        }),
        userSettings: {},
        recipient: { email: 'user@example.test' },
        message: sampleMessage(),
      });
      assert.equal(mailFromRes.ok, false);
      assert.equal(mailFromRes.failure, 'permanent');

      const rcpt550 = await transport.sendMessage({
        globalSettings: baseGlobalSettings({
          smtp_port: rcptServer.port,
          smtp_auth_type: 'none',
        }),
        userSettings: {},
        recipient: { email: 'missing@example.test' },
        message: sampleMessage(),
      });
      assert.equal(rcpt550.ok, false);
      assert.equal(rcpt550.failure, 'recipient');
      assert.match(rcpt550.error, /550 5\.1\.1/);

      const rcpt553 = await transport.sendMessage({
        globalSettings: baseGlobalSettings({
          smtp_port: rcptServer.port,
          smtp_auth_type: 'none',
        }),
        userSettings: {},
        recipient: { email: 'bad-syntax@example.test' },
        message: sampleMessage(),
      });
      assert.equal(rcpt553.ok, false);
      assert.equal(rcpt553.failure, 'recipient');
    } finally {
      await mailFromServer.close();
      await rcptServer.close();
    }
  });

  test('530 auth required on MAIL FROM / RCPT TO -> permanent', async () => {
    const server = await startMockSmtpServer({
      mode: 'starttls',
      tls: pki.validServer,
      authMechanisms: [],
      onRcptTo: () => '530 5.7.0 Must issue an AUTH command first',
    });
    try {
      const transport = harness.createEmailTransport({
        now: () => Date.now(),
        tlsOptions: { ca: pki.caCertPem },
      });
      const res = await transport.sendMessage({
        globalSettings: baseGlobalSettings({
          smtp_port: server.port,
          smtp_auth_type: 'none',
        }),
        userSettings: {},
        recipient: { email: 'user@example.test' },
        message: sampleMessage(),
      });
      assert.equal(res.ok, false);
      assert.equal(res.failure, 'permanent');
    } finally {
      await server.close();
    }
  });

  test('421 rate limit and 451 temporary error -> temporary (and rate_limited on testTransport)', async () => {
    const server421 = await startMockSmtpServer({
      mode: 'tls',
      tls: pki.validServer,
      greetingReply: '421 4.7.0 Too many connections, rate limit exceeded',
    });
    const server451 = await startMockSmtpServer({
      mode: 'starttls',
      tls: pki.validServer,
      authMechanisms: [],
      onDataBody: () => '451 4.3.0 Temporary local processing error',
    });
    try {
      const transport = harness.createEmailTransport({
        now: () => Date.now(),
        tlsOptions: { ca: pki.caCertPem },
      });

      await assert.rejects(
        () =>
          transport.testTransport({
            globalSettings: baseGlobalSettings({
              smtp_port: server421.port,
              smtp_security: 'tls',
            }),
          }),
        (err) => err.reason === 'rate_limited',
      );

      const res421 = await transport.sendMessage({
        globalSettings: baseGlobalSettings({
          smtp_port: server421.port,
          smtp_security: 'tls',
        }),
        userSettings: {},
        recipient: { email: 'user@example.test' },
        message: sampleMessage(),
      });
      assert.equal(res421.ok, false);
      assert.equal(res421.failure, 'temporary');

      const res451 = await transport.sendMessage({
        globalSettings: baseGlobalSettings({
          smtp_port: server451.port,
          smtp_auth_type: 'none',
        }),
        userSettings: {},
        recipient: { email: 'user@example.test' },
        message: sampleMessage(),
      });
      assert.equal(res451.ok, false);
      assert.equal(res451.failure, 'temporary');
    } finally {
      await server421.close();
      await server451.close();
    }
  });

  test('5xx on DATA (552 size/quota, 554 content policy) -> recipient; 452 on DATA -> temporary', async () => {
    const server552 = await startMockSmtpServer({
      mode: 'starttls',
      tls: pki.validServer,
      authMechanisms: [],
      onDataBody: () => '552 5.3.4 Message size exceeds fixed maximum',
    });
    const server554 = await startMockSmtpServer({
      mode: 'starttls',
      tls: pki.validServer,
      authMechanisms: [],
      onDataCmd: () => '554 5.7.1 Message rejected by content policy',
    });
    const server452 = await startMockSmtpServer({
      mode: 'starttls',
      tls: pki.validServer,
      authMechanisms: [],
      onDataBody: () => '452 4.2.2 Mailbox temporarily full',
    });
    try {
      const transport = harness.createEmailTransport({
        now: () => Date.now(),
        tlsOptions: { ca: pki.caCertPem },
      });

      const res552 = await transport.sendMessage({
        globalSettings: baseGlobalSettings({
          smtp_port: server552.port,
          smtp_auth_type: 'none',
        }),
        userSettings: {},
        recipient: { email: 'user@example.test' },
        message: sampleMessage(),
      });
      assert.equal(res552.ok, false);
      assert.equal(res552.failure, 'recipient');

      const res554 = await transport.sendMessage({
        globalSettings: baseGlobalSettings({
          smtp_port: server554.port,
          smtp_auth_type: 'none',
        }),
        userSettings: {},
        recipient: { email: 'user@example.test' },
        message: sampleMessage(),
      });
      assert.equal(res554.ok, false);
      assert.equal(res554.failure, 'recipient');

      const res452 = await transport.sendMessage({
        globalSettings: baseGlobalSettings({
          smtp_port: server452.port,
          smtp_auth_type: 'none',
        }),
        userSettings: {},
        recipient: { email: 'user@example.test' },
        message: sampleMessage(),
      });
      assert.equal(res452.ok, false);
      assert.equal(res452.failure, 'temporary');
    } finally {
      await server552.close();
      await server554.close();
      await server452.close();
    }
  });

  test('connection refused -> unreachable / temporary', async () => {
    // Acquire and immediately close an ephemeral port so connect gets ECONNREFUSED.
    const unusedPort = await new Promise((resolve, reject) => {
      const probe = net.createServer();
      probe.once('error', reject);
      probe.listen(0, '127.0.0.1', () => {
        const { port } = probe.address();
        probe.close(() => resolve(port));
      });
    });

    const transport = harness.createEmailTransport({
      now: () => Date.now(),
      tlsOptions: { ca: pki.caCertPem },
    });
    const globalSettings = baseGlobalSettings({ smtp_port: unusedPort });

    await assert.rejects(
      () => transport.testTransport({ globalSettings }),
      (err) => err.reason === 'unreachable',
    );
    const res = await transport.sendMessage({
      globalSettings,
      userSettings: {},
      recipient: { email: 'user@example.test' },
      message: sampleMessage(),
    });
    assert.equal(res.ok, false);
    assert.equal(res.failure, 'temporary');
  });

  test('hook timeout -> timeout / temporary', async () => {
    const server = await startMockSmtpServer({
      mode: 'starttls',
      tls: pki.validServer,
      greetingDelayMs: 5_000,
    });
    try {
      // Simulate clock almost at the 25 s deadline after initial connect.
      let calls = 0;
      const base = Date.now();
      const transport = harness.createEmailTransport({
        now: () => {
          calls += 1;
          return calls <= 2 ? base : base + 24_950;
        },
        tlsOptions: { ca: pki.caCertPem },
      });
      const globalSettings = baseGlobalSettings({ smtp_port: server.port });

      await assert.rejects(
        () => transport.testTransport({ globalSettings }),
        (err) => err.reason === 'timeout',
      );
    } finally {
      await server.close();
    }
  });
});

describe('Recipient email resolution (profile email vs custom email)', () => {
  test('uses context.recipient.email by default and follows profile email changes', async () => {
    const server = await startMockSmtpServer({
      mode: 'starttls',
      tls: pki.validServer,
      authMechanisms: [],
    });
    try {
      const transport = harness.createEmailTransport({
        now: () => Date.now(),
        tlsOptions: { ca: pki.caCertPem },
      });
      const globalSettings = baseGlobalSettings({
        smtp_port: server.port,
        smtp_auth_type: 'none',
      });

      const first = await transport.sendMessage({
        globalSettings,
        userSettings: {},
        recipient: { email: 'old-name@example.test' },
        message: sampleMessage(),
      });
      assert.equal(first.ok, true);
      assert.deepEqual(server.sessions[0].rcptTo, ['old-name@example.test']);

      const second = await transport.sendMessage({
        globalSettings,
        userSettings: { use_profile_email: true },
        recipient: { email: 'new-name@example.test' },
        message: sampleMessage(),
      });
      assert.equal(second.ok, true);
      assert.deepEqual(server.sessions[1].rcptTo, ['new-name@example.test']);
    } finally {
      await server.close();
    }
  });

  test('returns recipient failure when use_profile_email is on and recipient.email is null', async () => {
    const transport = harness.createEmailTransport();
    const res = await transport.sendMessage({
      globalSettings: baseGlobalSettings(),
      userSettings: { use_profile_email: true },
      recipient: { email: null },
      message: sampleMessage(),
    });
    assert.equal(res.ok, false);
    assert.equal(res.failure, 'recipient');
    assert.match(res.error, /profile/i);
  });

  test('uses custom userSettings.email_address when use_profile_email is false', async () => {
    const server = await startMockSmtpServer({
      mode: 'starttls',
      tls: pki.validServer,
      authMechanisms: [],
    });
    try {
      const transport = harness.createEmailTransport({
        now: () => Date.now(),
        tlsOptions: { ca: pki.caCertPem },
      });
      const res = await transport.sendMessage({
        globalSettings: baseGlobalSettings({
          smtp_port: server.port,
          smtp_auth_type: 'none',
        }),
        userSettings: {
          use_profile_email: false,
          email_address: 'alerts-custom@example.test',
        },
        recipient: { email: 'profile@example.test' },
        message: sampleMessage(),
      });
      assert.equal(res.ok, true);
      assert.deepEqual(server.sessions[0].rcptTo, ['alerts-custom@example.test']);
    } finally {
      await server.close();
    }
  });

  test('rejects invalid or empty custom email_address as recipient failure', async () => {
    const transport = harness.createEmailTransport();
    const emptyRes = await transport.sendMessage({
      globalSettings: baseGlobalSettings(),
      userSettings: { use_profile_email: false, email_address: '   ' },
      recipient: { email: 'profile@example.test' },
      message: sampleMessage(),
    });
    assert.equal(emptyRes.ok, false);
    assert.equal(emptyRes.failure, 'recipient');

    const badRes = await transport.sendMessage({
      globalSettings: baseGlobalSettings(),
      userSettings: { use_profile_email: false, email_address: 'not-an-email' },
      recipient: { email: 'profile@example.test' },
      message: sampleMessage(),
    });
    assert.equal(badRes.ok, false);
    assert.equal(badRes.failure, 'recipient');
  });
});

describe('Security, CRLF injection, Cyrillic, HTML escaping, and dot-stuffing', () => {
  test('rejects CRLF header injection in email addresses and settings', async () => {
    const transport = harness.createEmailTransport();

    await assert.rejects(
      () =>
        transport.testTransport({
          globalSettings: baseGlobalSettings({
            from_email: 'ok@example.test\r\nBcc: evil@attacker.test',
          }),
        }),
      (err) => err.reason === 'address_invalid',
    );

    await assert.rejects(
      () =>
        transport.testTransport({
          globalSettings: baseGlobalSettings({
            from_name: 'INTERA\r\nBcc: evil@attacker.test',
          }),
        }),
      (err) => err.reason === 'address_invalid',
    );

    await assert.rejects(
      () =>
        transport.testTransport({
          globalSettings: baseGlobalSettings({
            smtp_host: 'smtp.example.test\r\nQUIT',
          }),
        }),
      (err) => err.reason === 'address_invalid',
    );

    const injectedRecipient = await transport.sendMessage({
      globalSettings: baseGlobalSettings(),
      userSettings: {
        use_profile_email: false,
        email_address: 'user@example.test\r\nBcc: evil@attacker.test',
      },
      message: sampleMessage(),
    });
    assert.equal(injectedRecipient.ok, false);
    assert.equal(injectedRecipient.failure, 'recipient');
  });

  test('sanitizes CRLF in dynamic message.title so no extra headers can be injected', () => {
    const built = harness.buildMimeEmail({
      fromEmail: 'notify@example.test',
      fromName: 'INTERA',
      replyTo: null,
      toEmail: 'user@example.test',
      subjectPrefix: '[INTERA]',
      message: sampleMessage({
        title: 'Alert\r\nBcc: evil@attacker.test\nX-Injected: yes',
      }),
    });
    const parsed = parseMultipartEmail(built.rawMessage);
    assert.equal(parsed.headers.get('bcc'), undefined);
    assert.equal(parsed.headers.get('x-injected'), undefined);
    assert.equal(
      parsed.headers.get('subject')[0],
      '[INTERA] [CRITICAL] Alert Bcc: evil@attacker.test X-Injected: yes',
    );
  });

  test('encodes Cyrillic in Subject and From name per RFC 2047 and preserves UTF-8 in text/html', async () => {
    const server = await startMockSmtpServer({
      mode: 'starttls',
      tls: pki.validServer,
      authMechanisms: [],
    });
    try {
      const transport = harness.createEmailTransport({
        now: () => Date.now(),
        tlsOptions: { ca: pki.caCertPem },
      });
      const res = await transport.sendMessage({
        globalSettings: baseGlobalSettings({
          smtp_port: server.port,
          smtp_auth_type: 'none',
          from_name: 'Уведомления INTERA',
          subject_prefix: '[ИНТЕРА]',
        }),
        userSettings: {},
        recipient: { email: 'ivan@example.test' },
        message: sampleMessage({
          title: 'Сбой интеграции с платёжным шлюзом и проверка длинной кириллической темы письма',
          text: 'Сервис не отвечает более 5 минут.\nПроверьте статус подключения.',
          severity: 'critical',
        }),
      });
      assert.equal(res.ok, true);

      const parsed = parseMultipartEmail(server.sessions[0].rawData);
      const rawSubject = parsed.headers.get('subject')[0];
      assert.match(rawSubject, /=\?UTF-8\?B\?/);
      // Every individual RFC 2047 encoded-word must stay <= 75 characters.
      for (const word of rawSubject.match(/=\?UTF-8\?B\?[A-Za-z0-9+/=]+\?=/g) ?? []) {
        assert.ok(word.length <= 75, `encoded-word exceeds 75 chars: ${word.length}`);
      }
      assert.equal(
        decodeRfc2047(rawSubject),
        '[ИНТЕРА] [CRITICAL] Сбой интеграции с платёжным шлюзом и проверка длинной кириллической темы письма',
      );
      assert.equal(
        decodeRfc2047(parsed.headers.get('from')[0]),
        'Уведомления INTERA <notify@example.test>',
      );
      assert.match(parsed.plainText, /Сервис не отвечает более 5 минут\./);
      assert.match(parsed.html, /Сбой интеграции с платёжным шлюзом/);
      assert.match(parsed.html, /Проверьте статус подключения\./);
    } finally {
      await server.close();
    }
  });

  test('escapes HTML tags and rejects unsafe non-http(s) links', () => {
    const built = harness.buildMimeEmail({
      fromEmail: 'notify@example.test',
      fromName: 'INTERA',
      replyTo: null,
      toEmail: 'user@example.test',
      subjectPrefix: '[INTERA]',
      message: sampleMessage({
        title: '<script>alert("xss")</script> & "quotes"',
        text: 'Line 1 <b>bold</b> & \'single\'\nLine 2 <img src=x onerror=alert(1)>',
        link: 'javascript:alert(1)',
      }),
    });

    assert.doesNotMatch(built.html, /<script>/i);
    assert.doesNotMatch(built.html, /<img\b/i);
    assert.doesNotMatch(built.html, /javascript:/i);
    assert.doesNotMatch(built.html, /Open in INTERA/);
    assert.match(built.html, /&lt;script&gt;alert\(&quot;xss&quot;\)&lt;\/script&gt;/);
    assert.match(built.html, /&lt;b&gt;bold&lt;\/b&gt; &amp; &#39;single&#39;/);
    // Without Reply-To, both bodies include the "do not reply" notice.
    assert.match(built.plainText, /Please do not reply to this email\./);
    assert.match(built.html, /Please do not reply to this email\./);
  });

  test('omits "Please do not reply" footer sentence when Reply-To is configured', () => {
    const withReplyTo = harness.buildMimeEmail({
      fromEmail: 'notify@example.test',
      fromName: 'INTERA',
      replyTo: 'helpdesk@example.test',
      toEmail: 'user@example.test',
      subjectPrefix: '[INTERA]',
      message: sampleMessage(),
    });
    assert.match(
      withReplyTo.plainText,
      /This is an automated notification from your INTERA instance\./,
    );
    assert.match(
      withReplyTo.html,
      /This is an automated notification from your INTERA instance\./,
    );
    assert.doesNotMatch(withReplyTo.plainText, /Please do not reply/i);
    assert.doesNotMatch(withReplyTo.html, /Please do not reply/i);
    assert.match(
      withReplyTo.plainText,
      /Manage your notification preferences in your INTERA profile\./,
    );
    assert.match(
      withReplyTo.html,
      /Manage your notification preferences in your INTERA profile\./,
    );
  });

  test('parseSafeNotificationLink consistently rejects control chars across repeated calls', () => {
    // Regression check: regex used with .test() must not retain global lastIndex state
    // (a long match followed by a shorter string with control chars would miss it).
    for (let i = 0; i < 4; i += 1) {
      assert.equal(
        harness.parseSafeNotificationLink(
          'https://example.test/very/long/path/before/control\rchar',
        ),
        null,
      );
      assert.equal(
        harness.parseSafeNotificationLink('https://a.test/x\ry'),
        null,
      );
      assert.equal(
        harness.parseSafeNotificationLink('https://example.test/\r'),
        null,
      );
      assert.equal(
        harness.parseSafeNotificationLink('https://example.test/a\nb'),
        null,
      );
      assert.equal(
        harness.parseSafeNotificationLink('  https://example.test/ok  '),
        'https://example.test/ok',
      );
    }
  });

  test('dot-stuffing protects lone "." and leading-dot lines on the wire during SMTP DATA', async () => {
    // Unit check of dotStuffSmtpData
    const rawWithDots = 'Subject: Dot test\r\n\r\n.first\n.\n..double\nnormal';
    const stuffed = harness.dotStuffSmtpData(rawWithDots);
    assert.equal(
      stuffed,
      'Subject: Dot test\r\n\r\n..first\r\n..\r\n...double\r\nnormal\r\n',
    );

    // End-to-end wire transmission via sendSmtpMessage
    const server = await startMockSmtpServer({
      mode: 'starttls',
      tls: pki.validServer,
      authMechanisms: [],
    });
    try {
      const config = harness.parseSmtpConfig(
        baseGlobalSettings({
          smtp_port: server.port,
          smtp_auth_type: 'none',
        }),
      );
      await harness.sendSmtpMessage(
        config,
        'dot@example.test',
        rawWithDots,
        Date.now() + 10_000,
        { now: () => Date.now(), tlsOptions: { ca: pki.caCertPem } },
      );

      assert.equal(server.sessions.length, 1);
      // On the wire, dots must have been doubled so "." did not terminate DATA prematurely.
      assert.match(server.sessions[0].wireData, /\r\n\.\.first\r\n\.\.\r\n\.\.\.double\r\n/);
      // After RFC 5321 unstuffing by the server, original content is preserved intact.
      assert.equal(
        server.sessions[0].rawData,
        'Subject: Dot test\r\n\r\n.first\r\n.\r\n..double\r\nnormal\r\n',
      );
    } finally {
      await server.close();
    }
  });
});

describe('Settings validation edge cases', () => {
  test('rejects URLs, embedded ports, invalid ports, and missing password credentials', () => {
    assert.throws(
      () => harness.parseSmtpHost('smtp://smtp.example.test'),
      (err) => err.reason === 'address_invalid',
    );
    assert.throws(
      () => harness.parseSmtpHost('smtp.example.test:587'),
      (err) => err.reason === 'address_invalid',
    );
    assert.throws(
      () => harness.parseSmtpPort(0),
      (err) => err.reason === 'address_invalid',
    );
    assert.throws(
      () => harness.parseSmtpPort(70000),
      (err) => err.reason === 'address_invalid',
    );
    assert.throws(
      () => harness.parseSmtpPort(587.5),
      (err) => err.reason === 'address_invalid',
    );
    assert.throws(
      () =>
        harness.parseSmtpConfig(
          baseGlobalSettings({ smtp_password: '' }),
        ),
      (err) => err.reason === 'credentials_invalid',
    );
  });

  test('supports internationalized (Unicode and punycode) domains in sender, Reply-To, and recipient', async () => {
    assert.equal(
      harness.normalizeEmailAddress('info@xn--80ak6aa92e.xn--p1ai'),
      'info@xn--80ak6aa92e.xn--p1ai',
    );
    assert.equal(
      harness.normalizeEmailAddress('ivan@почта.рф'),
      'ivan@xn--80a1acny.xn--p1ai',
    );
    assert.equal(
      harness.normalizeEmailAddress('support@bücher.de'),
      'support@xn--bcher-kva.de',
    );
    assert.equal(harness.isValidEmailAddress('info@xn--80ak6aa92e.xn--p1ai'), true);
    assert.equal(harness.isValidEmailAddress('ivan@почта.рф'), true);
    assert.equal(harness.isValidEmailAddress('user@xn--'), false);
    assert.equal(harness.isValidEmailAddress('user@example.xn--'), false);
    assert.equal(harness.isValidEmailAddress('user@127.0.0.1'), false);
    assert.equal(harness.isValidEmailAddress('user@127.1'), false);
    assert.equal(harness.isValidEmailAddress('иван@почта.рф'), false);
    assert.equal(
      harness.parseSmtpHost('smtp.почта.рф'),
      'smtp.xn--80a1acny.xn--p1ai',
    );

    // Non-ASCII local parts are rejected with a clear SMTPUTF8 explanation.
    assert.throws(
      () =>
        harness.parseSmtpConfig(
          baseGlobalSettings({ from_email: 'иван@почта.рф' }),
        ),
      (err) =>
        err.reason === 'address_invalid' &&
        /ASCII/i.test(err.message) &&
        /SMTPUTF8/i.test(err.message),
    );
    assert.throws(
      () =>
        harness.parseSmtpConfig(
          baseGlobalSettings({ reply_to: 'поддержка@почта.рф' }),
        ),
      (err) =>
        err.reason === 'address_invalid' &&
        /ASCII/i.test(err.message) &&
        /SMTPUTF8/i.test(err.message),
    );
    const badProfileRecipient = harness.resolveRecipientEmail(
      {},
      { email: 'иван@почта.рф' },
    );
    assert.equal(badProfileRecipient.ok, false);
    assert.match(badProfileRecipient.error, /ASCII/i);

    const badManualRecipient = harness.resolveRecipientEmail(
      { use_profile_email: false, email_address: 'иван@почта.рф' },
      { email: 'ok@example.test' },
    );
    assert.equal(badManualRecipient.ok, false);
    assert.match(badManualRecipient.error, /ASCII/i);

    // End-to-end delivery sends ASCII punycode on the wire and in headers/Message-ID.
    const server = await startMockSmtpServer({
      mode: 'starttls',
      tls: pki.validServer,
      authMechanisms: [],
    });
    try {
      const transport = harness.createEmailTransport({
        now: () => Date.UTC(2026, 11, 24, 9, 0, 0),
        hostname: () => 'intera-worker',
        tlsOptions: { ca: pki.caCertPem },
      });
      const globalSettings = baseGlobalSettings({
        smtp_port: server.port,
        smtp_auth_type: 'none',
        from_email: 'alerts@почта.рф',
        reply_to: 'support@bücher.de',
      });

      const unicodeSend = await transport.sendMessage({
        globalSettings,
        userSettings: {},
        recipient: { email: 'ivan@почта.рф' },
        message: sampleMessage(),
      });
      assert.equal(unicodeSend.ok, true);
      assert.match(
        unicodeSend.externalReference,
        /^<[^@\s]+@xn--80a1acny\.xn--p1ai>$/,
      );

      const firstSession = server.sessions[0];
      assert.equal(firstSession.mailFrom, 'alerts@xn--80a1acny.xn--p1ai');
      assert.deepEqual(firstSession.rcptTo, ['ivan@xn--80a1acny.xn--p1ai']);

      const parsedFirst = parseMultipartEmail(firstSession.rawData);
      assert.equal(
        parsedFirst.headers.get('from')[0],
        'INTERA Notifications <alerts@xn--80a1acny.xn--p1ai>',
      );
      assert.equal(
        parsedFirst.headers.get('to')[0],
        '<ivan@xn--80a1acny.xn--p1ai>',
      );
      assert.equal(
        parsedFirst.headers.get('reply-to')[0],
        '<support@xn--bcher-kva.de>',
      );
      assert.equal(
        parsedFirst.headers.get('message-id')[0],
        unicodeSend.externalReference,
      );

      const punycodeSend = await transport.sendMessage({
        globalSettings: baseGlobalSettings({
          smtp_port: server.port,
          smtp_auth_type: 'none',
          from_email: 'info@xn--80ak6aa92e.xn--p1ai',
        }),
        userSettings: {
          use_profile_email: false,
          email_address: 'ops@xn--80ak6aa92e.xn--p1ai',
        },
        recipient: { email: null },
        message: sampleMessage(),
      });
      assert.equal(punycodeSend.ok, true);
      assert.equal(server.sessions[1].mailFrom, 'info@xn--80ak6aa92e.xn--p1ai');
      assert.deepEqual(server.sessions[1].rcptTo, [
        'ops@xn--80ak6aa92e.xn--p1ai',
      ]);
    } finally {
      await server.close();
    }
  });

  test('selects safe EHLO identity (FQDN or local address literal) without impersonating sender domain', async () => {
    assert.equal(
      harness.resolveEhloIdentity('10.0.0.5', 'worker-01.intera.example'),
      'worker-01.intera.example',
    );
    assert.equal(
      harness.resolveEhloIdentity('10.0.0.5', 'container-a1b2c3'),
      '[10.0.0.5]',
    );
    assert.equal(
      harness.resolveEhloIdentity('10.0.0.5', 'macbook.local'),
      '[10.0.0.5]',
    );
    assert.equal(
      harness.resolveEhloIdentity('10.0.0.5', 'localhost.localdomain'),
      '[10.0.0.5]',
    );
    assert.equal(
      harness.resolveEhloIdentity('::ffff:10.0.0.5', 'intera-worker'),
      '[10.0.0.5]',
    );
    assert.equal(
      harness.resolveEhloIdentity('2001:db8::1', 'intera-worker'),
      '[IPv6:2001:db8::1]',
    );
    assert.equal(
      harness.resolveEhloIdentity('fe80::1%eth0', 'intera-worker'),
      '[IPv6:fe80::1]',
    );
    assert.equal(
      harness.resolveEhloIdentity(undefined, 'intera-worker'),
      '[127.0.0.1]',
    );

    const server = await startMockSmtpServer({
      mode: 'starttls',
      tls: pki.validServer,
      authMechanisms: [],
    });
    try {
      const literalTransport = harness.createEmailTransport({
        now: () => Date.now(),
        hostname: () => 'docker-1234',
        tlsOptions: { ca: pki.caCertPem },
      });
      await literalTransport.testTransport({
        globalSettings: baseGlobalSettings({
          smtp_port: server.port,
          smtp_auth_type: 'none',
          from_email: 'alerts@gmail.com',
        }),
      });
      assert.deepEqual(
        server.sessions[0].commands.filter((c) => c.startsWith('EHLO ')),
        ['EHLO [127.0.0.1]', 'EHLO [127.0.0.1]'],
      );

      const fqdnTransport = harness.createEmailTransport({
        now: () => Date.now(),
        hostname: () => 'relay.intera.example',
        tlsOptions: { ca: pki.caCertPem },
      });
      await fqdnTransport.testTransport({
        globalSettings: baseGlobalSettings({
          smtp_port: server.port,
          smtp_auth_type: 'none',
          from_email: 'alerts@gmail.com',
        }),
      });
      assert.deepEqual(
        server.sessions[1].commands.filter((c) => c.startsWith('EHLO ')),
        ['EHLO relay.intera.example', 'EHLO relay.intera.example'],
      );
    } finally {
      await server.close();
    }
  });
});
