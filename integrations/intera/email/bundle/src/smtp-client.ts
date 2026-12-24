import net from 'node:net';
import os from 'node:os';
import tls from 'node:tls';
import { domainToASCII } from 'node:url';
import {
  FALLBACK_EHLO_LITERAL,
  MAX_HOST_LENGTH,
  MAX_SMTP_LINE_BYTES,
  MAX_SMTP_REPLY_LINES,
  MIN_TLS_VERSION,
  QUIT_TIMEOUT_MS,
  SMTP_AUTH_PASSWORD,
  SMTP_SECURITY_STARTTLS,
  SMTP_SECURITY_TLS,
  STEP_TIMEOUT_MS,
} from './constants';
import {
  SmtpNetworkError,
  SmtpResponseError,
  SmtpTlsError,
  isTlsSocketError,
  sanitizeServerText,
  type TSmtpStage,
} from './errors';
import { dotStuffSmtpData } from './mime';
import type { ISmtpConnectionConfig } from './validation';

export interface ISmtpCapabilities {
  supportsStarttls: boolean;
  authMechanisms: ReadonlySet<string>;
}

export interface ISmtpVerifyResult {
  tlsProtocol: string | null;
  authMechanism: string | null;
  greetingHost: string | null;
}

export interface ISmtpSendResult {
  responseCode: number;
  responseText: string;
}

/** Optional test-only TLS overrides (e.g. a loopback test CA certificate). */
export interface ISmtpTestTlsOptions {
  ca?: string | Buffer | Array<string | Buffer>;
}

export interface ISmtpClientDeps {
  now: () => number;
  /** Optional override for the local host name used when selecting the EHLO identity. */
  hostname?: () => string;
  /** Test-only TLS options (never populated from runtime settings). */
  tlsOptions?: ISmtpTestTlsOptions;
}

export const defaultSmtpClientDeps: ISmtpClientDeps = {
  now: () => Date.now(),
};

interface ISmtpReply {
  statusCode: number;
  enhancedCode: string | null;
  lines: string[];
  text: string;
}

const REPLY_LINE_PATTERN = /^(\d{3})(?:([ -])(.*))?$/;
const ENHANCED_CODE_PATTERN = /^([245]\.\d{1,3}\.\d{1,3})(?:\s|$)/;
const STARTTLS_CAPABILITY_PATTERN = /^STARTTLS(?:\s|$)/i;
const AUTH_CAPABILITY_PATTERN = /^AUTH(?:[ =])(.+)$/i;
const EHLO_CONTROL_OR_SPACE_PATTERN = /[\u0000-\u0020\u007F]/;
const EHLO_NON_ASCII_PATTERN = /[^\x00-\x7F]/;
const EHLO_HOSTNAME_LABEL_PATTERN =
  /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?$/;
const EHLO_TLD_PATTERN = /^(?:[A-Za-z]{2,63}|xn--[A-Za-z0-9-]{1,59})$/;
const IPV4_MAPPED_IPV6_PATTERN = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/i;
const LOCAL_ONLY_TLDS: ReadonlySet<string> = new Set([
  'arpa',
  'home',
  'internal',
  'invalid',
  'lan',
  'local',
  'localdomain',
  'localhost',
]);

/**
 * Verifies TCP connectivity, mandatory TLS 1.2+ (Implicit TLS or STARTTLS
 * upgrade with certificate validation), EHLO readiness, and optional AUTH
 * without sending any email.
 */
export async function verifySmtpConnection(
  config: ISmtpConnectionConfig,
  deadlineMs: number,
  deps: ISmtpClientDeps = defaultSmtpClientDeps,
): Promise<ISmtpVerifyResult> {
  const session = new SmtpSession(config, deadlineMs, deps);
  try {
    const info = await session.connectAndAuthenticate();
    await session.quitGracefully();
    return info;
  } finally {
    session.destroy();
  }
}

/**
 * Connects, secures TLS/STARTTLS, authenticates, and transmits one email via
 * `MAIL FROM`, `RCPT TO`, and dot-stuffed `DATA`.
 */
export async function sendSmtpMessage(
  config: ISmtpConnectionConfig,
  recipientEmail: string,
  rawMessage: string,
  deadlineMs: number,
  deps: ISmtpClientDeps = defaultSmtpClientDeps,
): Promise<ISmtpSendResult> {
  const session = new SmtpSession(config, deadlineMs, deps);
  try {
    await session.connectAndAuthenticate();

    await session.command(`MAIL FROM:<${config.fromEmail}>`, 'mail_from', [250]);
    await session.command(`RCPT TO:<${recipientEmail}>`, 'rcpt_to', [250, 251]);
    await session.command('DATA', 'data_cmd', [354]);

    const stuffed = `${dotStuffSmtpData(rawMessage)}.\r\n`;
    const dataReply = await session.sendRawPayload(stuffed, 'data_body', [250]);

    await session.quitGracefully();
    return {
      responseCode: dataReply.statusCode,
      responseText: dataReply.text,
    };
  } finally {
    session.destroy();
  }
}

class SmtpSession {
  private plainSocket: net.Socket | null = null;
  private tlsSocket: tls.TLSSocket | null = null;
  private reader: SmtpLineReader | null = null;
  private ehloIdentity: string | null = null;

  constructor(
    private readonly config: ISmtpConnectionConfig,
    private readonly deadlineMs: number,
    private readonly deps: ISmtpClientDeps,
  ) {}

  async connectAndAuthenticate(): Promise<ISmtpVerifyResult> {
    let greeting: ISmtpReply;
    let capabilities: ISmtpCapabilities;

    if (this.config.security === SMTP_SECURITY_TLS) {
      const secureSocket = await this.openImplicitTlsSocket();
      this.tlsSocket = secureSocket;
      this.ehloIdentity = this.computeEhloIdentity(secureSocket.localAddress);
      this.reader = new SmtpLineReader(secureSocket);
      greeting = await this.readExpectedReply('greeting', [220]);
      capabilities = await this.ehlo();
    } else if (this.config.security === SMTP_SECURITY_STARTTLS) {
      const plain = await this.openPlainTcpSocket();
      this.plainSocket = plain;
      this.ehloIdentity = this.computeEhloIdentity(plain.localAddress);
      this.reader = new SmtpLineReader(plain);
      greeting = await this.readExpectedReply('greeting', [220]);

      const preTlsCaps = await this.ehlo();
      if (!preTlsCaps.supportsStarttls) {
        throw new SmtpTlsError(
          'SMTP server does not advertise STARTTLS support; unencrypted delivery is not allowed.',
        );
      }

      await this.command('STARTTLS', 'starttls', [220]);

      // RFC 3207 §4.2 / CVE-2011-0411: reject pipelined plaintext bytes buffered
      // after the 220 STARTTLS response before starting the TLS handshake.
      if (this.reader.hasBufferedData()) {
        throw new SmtpTlsError(
          'SMTP server sent unexpected plaintext data after STARTTLS confirmation.',
        );
      }
      this.reader.detach();
      this.reader = null;

      const upgraded = await this.upgradeToTls(plain);
      this.tlsSocket = upgraded;
      this.reader = new SmtpLineReader(upgraded);

      // RFC 3207 §4.2 requires issuing EHLO again after TLS negotiation and
      // discarding pre-TLS capabilities.
      capabilities = await this.ehlo();
    } else {
      throw new SmtpTlsError('Unsupported SMTP encryption mode.');
    }

    const authMechanism = await this.authenticateIfNeeded(capabilities);
    const tlsProtocol = this.tlsSocket?.getProtocol() ?? null;
    const greetingHost = extractGreetingHost(greeting.lines[0] ?? '');

    return { tlsProtocol, authMechanism, greetingHost };
  }

  async command(
    line: string,
    stage: TSmtpStage,
    expectedCodes: readonly number[],
  ): Promise<ISmtpReply> {
    const socket = this.requireActiveSocket();
    await this.writeAll(socket, `${line}\r\n`, stage);
    return this.readExpectedReply(stage, expectedCodes);
  }

  async sendRawPayload(
    payload: string,
    stage: TSmtpStage,
    expectedCodes: readonly number[],
  ): Promise<ISmtpReply> {
    const socket = this.requireActiveSocket();
    await this.writeAll(socket, payload, stage);
    return this.readExpectedReply(stage, expectedCodes);
  }

  async quitGracefully(): Promise<void> {
    if (!this.tlsSocket || this.tlsSocket.destroyed || !this.reader) {
      return;
    }
    const remaining = this.deadlineMs - this.deps.now();
    if (remaining <= 0) {
      return;
    }
    const timeoutMs = Math.min(QUIT_TIMEOUT_MS, remaining);
    try {
      await writeSocketWithTimeout(this.tlsSocket, 'QUIT\r\n', timeoutMs, 'quit');
      await this.reader.readReply('quit', timeoutMs);
    } catch {
      // Best-effort QUIT: never turn a completed verify/send into a failure.
    }
  }

  destroy(): void {
    this.reader?.detach();
    this.reader = null;
    if (this.tlsSocket && !this.tlsSocket.destroyed) {
      this.tlsSocket.destroy();
    }
    if (this.plainSocket && !this.plainSocket.destroyed) {
      this.plainSocket.destroy();
    }
    this.tlsSocket = null;
    this.plainSocket = null;
  }

  private computeEhloIdentity(localAddress: string | undefined): string {
    const rawHostname = (this.deps.hostname ?? os.hostname)();
    return resolveEhloIdentity(localAddress, rawHostname);
  }

  private async ehlo(): Promise<ISmtpCapabilities> {
    const identity =
      this.ehloIdentity ??
      this.computeEhloIdentity(
        this.tlsSocket?.localAddress ?? this.plainSocket?.localAddress,
      );
    const reply = await this.command(`EHLO ${identity}`, 'ehlo', [250]);
    return parseEhloCapabilities(reply.lines);
  }

  private async authenticateIfNeeded(
    capabilities: ISmtpCapabilities,
  ): Promise<string | null> {
    if (this.config.authType !== SMTP_AUTH_PASSWORD) {
      return null;
    }
    const username = this.config.username ?? '';
    const password = this.config.password ?? '';
    const mechanisms = capabilities.authMechanisms;

    if (mechanisms.has('PLAIN')) {
      const payload = Buffer.from(`\0${username}\0${password}`, 'utf8').toString(
        'base64',
      );
      const reply = await this.command(`AUTH PLAIN ${payload}`, 'auth', [
        235, 334,
      ]);
      if (reply.statusCode === 334) {
        await this.command(payload, 'auth', [235]);
      }
      return 'PLAIN';
    }

    if (mechanisms.has('LOGIN')) {
      await this.command('AUTH LOGIN', 'auth', [334]);
      const userB64 = Buffer.from(username, 'utf8').toString('base64');
      await this.command(userB64, 'auth', [334]);
      const passB64 = Buffer.from(password, 'utf8').toString('base64');
      await this.command(passB64, 'auth', [235]);
      return 'LOGIN';
    }

    if (mechanisms.size === 0) {
      throw new SmtpResponseError(
        'auth',
        535,
        '5.7.8',
        'SMTP server did not advertise AUTH support over TLS',
      );
    }

    const advertised = [...mechanisms].sort().join(', ');
    throw new SmtpResponseError(
      'auth',
      504,
      '5.7.4',
      `SMTP server advertises AUTH (${advertised}); only PLAIN and LOGIN are supported`,
    );
  }

  private requireActiveSocket(): net.Socket | tls.TLSSocket {
    const socket = this.tlsSocket ?? this.plainSocket;
    if (!socket || socket.destroyed) {
      throw new SmtpNetworkError('SMTP connection closed unexpectedly.');
    }
    return socket;
  }

  private stepTimeoutMs(stage: TSmtpStage): number {
    const remaining = this.deadlineMs - this.deps.now();
    if (remaining <= 0) {
      throw new SmtpNetworkError(
        `SMTP operation timed out during ${stage}.`,
        true,
        'ETIMEDOUT',
      );
    }
    return Math.min(STEP_TIMEOUT_MS, remaining);
  }

  private async readExpectedReply(
    stage: TSmtpStage,
    expectedCodes: readonly number[],
  ): Promise<ISmtpReply> {
    if (!this.reader) {
      throw new SmtpNetworkError('SMTP connection is not open.');
    }
    const timeoutMs = this.stepTimeoutMs(stage);
    const reply = await this.reader.readReply(stage, timeoutMs);
    if (!expectedCodes.includes(reply.statusCode)) {
      if (stage === 'starttls') {
        throw new SmtpTlsError(
          `SMTP server rejected STARTTLS (${reply.statusCode}${reply.text ? `: ${sanitizeServerText(reply.text)}` : ''}).`,
        );
      }
      throw new SmtpResponseError(
        stage,
        reply.statusCode,
        reply.enhancedCode,
        reply.text,
      );
    }
    return reply;
  }

  private async writeAll(
    socket: net.Socket | tls.TLSSocket,
    payload: string,
    stage: TSmtpStage,
  ): Promise<void> {
    const timeoutMs = this.stepTimeoutMs(stage);
    await writeSocketWithTimeout(socket, payload, timeoutMs, stage);
  }

  private openPlainTcpSocket(): Promise<net.Socket> {
    const timeoutMs = this.stepTimeoutMs('connect');
    const { host, port } = this.config;
    return new Promise<net.Socket>((resolve, reject) => {
      let settled = false;
      const socket = net.createConnection({ host, port });

      const cleanup = () => {
        clearTimeout(timer);
        socket.removeListener('connect', onConnect);
        socket.removeListener('error', onError);
        socket.removeListener('close', onClose);
      };

      const finishError = (err: Error) => {
        if (settled) return;
        settled = true;
        cleanup();
        socket.destroy();
        reject(err);
      };

      const onConnect = () => {
        if (settled) return;
        settled = true;
        cleanup();
        resolve(socket);
      };

      const onError = (err: Error) => {
        finishError(wrapSocketError(err, 'connect', host, port));
      };

      const onClose = () => {
        finishError(
          new SmtpNetworkError(
            `SMTP server ${host}:${port} closed the connection before greeting.`,
          ),
        );
      };

      const timer = setTimeout(() => {
        finishError(
          new SmtpNetworkError(
            `Timed out connecting to SMTP server ${host}:${port}.`,
            true,
            'ETIMEDOUT',
          ),
        );
      }, timeoutMs);

      socket.once('connect', onConnect);
      socket.once('error', onError);
      socket.once('close', onClose);
    });
  }

  private openImplicitTlsSocket(): Promise<tls.TLSSocket> {
    const timeoutMs = this.stepTimeoutMs('connect');
    const { host, port } = this.config;
    return this.connectTlsSocket(
      {
        host,
        port,
        servername: tlsServernameFor(host),
        rejectUnauthorized: true,
        minVersion: MIN_TLS_VERSION,
        checkServerIdentity: (_hostname, cert) =>
          tls.checkServerIdentity(host, cert),
        ...(this.deps.tlsOptions?.ca !== undefined && {
          ca: this.deps.tlsOptions.ca,
        }),
      },
      timeoutMs,
      'connect',
    );
  }

  private upgradeToTls(plainSocket: net.Socket): Promise<tls.TLSSocket> {
    const timeoutMs = this.stepTimeoutMs('starttls');
    const { host } = this.config;
    return this.connectTlsSocket(
      {
        socket: plainSocket,
        host,
        servername: tlsServernameFor(host),
        rejectUnauthorized: true,
        minVersion: MIN_TLS_VERSION,
        checkServerIdentity: (_hostname, cert) =>
          tls.checkServerIdentity(host, cert),
        ...(this.deps.tlsOptions?.ca !== undefined && {
          ca: this.deps.tlsOptions.ca,
        }),
      },
      timeoutMs,
      'starttls',
    );
  }

  private connectTlsSocket(
    options: tls.ConnectionOptions,
    timeoutMs: number,
    stage: TSmtpStage,
  ): Promise<tls.TLSSocket> {
    const { host, port } = this.config;
    return new Promise<tls.TLSSocket>((resolve, reject) => {
      let settled = false;
      const socket = tls.connect(options);

      const cleanup = () => {
        clearTimeout(timer);
        socket.removeListener('secureConnect', onSecureConnect);
        socket.removeListener('error', onError);
        socket.removeListener('close', onClose);
      };

      const finishError = (err: Error) => {
        if (settled) return;
        settled = true;
        cleanup();
        socket.destroy();
        reject(err);
      };

      const onSecureConnect = () => {
        if (settled) return;
        if (!socket.authorized) {
          const reason = socket.authorizationError
            ? String(socket.authorizationError)
            : 'certificate verification failed';
          finishError(
            new SmtpTlsError(
              `TLS certificate verification failed for ${host}: ${reason}.`,
            ),
          );
          return;
        }
        settled = true;
        cleanup();
        resolve(socket);
      };

      const onError = (err: Error) => {
        if (stage === 'starttls' || isTlsSocketError(err)) {
          finishError(wrapTlsError(err, host, port));
          return;
        }
        finishError(wrapSocketError(err, stage, host, port));
      };

      const onClose = () => {
        finishError(
          stage === 'starttls'
            ? new SmtpTlsError(
                `SMTP server ${host}:${port} closed the connection during TLS handshake.`,
              )
            : new SmtpNetworkError(
                `SMTP server ${host}:${port} closed the connection during TLS handshake.`,
              ),
        );
      };

      const timer = setTimeout(() => {
        finishError(
          new SmtpNetworkError(
            `Timed out during TLS handshake with ${host}:${port}.`,
            true,
            'ETIMEDOUT',
          ),
        );
      }, timeoutMs);

      socket.once('secureConnect', onSecureConnect);
      socket.once('error', onError);
      socket.once('close', onClose);
    });
  }
}

class SmtpLineReader {
  private buffer: Buffer = Buffer.alloc(0);
  private queuedLines: string[] = [];
  private terminalError: Error | null = null;
  private waiter: {
    resolve: (line: string) => void;
    reject: (err: Error) => void;
  } | null = null;
  private detached = false;

  private readonly onData = (chunk: Buffer | string) => {
    const incoming = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk, 'utf8');
    this.buffer =
      this.buffer.length === 0 ? incoming : Buffer.concat([this.buffer, incoming]);

    let newlineIndex = this.buffer.indexOf(0x0a);
    while (newlineIndex !== -1) {
      if (newlineIndex > MAX_SMTP_LINE_BYTES) {
        this.failAll(
          new SmtpNetworkError('SMTP server sent an excessively long response line.'),
        );
        return;
      }
      let lineEnd = newlineIndex;
      if (lineEnd > 0 && this.buffer[lineEnd - 1] === 0x0d) {
        lineEnd -= 1;
      }
      const line = this.buffer.subarray(0, lineEnd).toString('utf8');
      this.buffer = this.buffer.subarray(newlineIndex + 1);

      if (this.waiter) {
        const active = this.waiter;
        this.waiter = null;
        active.resolve(line);
      } else {
        this.queuedLines.push(line);
      }
      newlineIndex = this.buffer.indexOf(0x0a);
    }

    if (this.buffer.length > MAX_SMTP_LINE_BYTES) {
      this.failAll(
        new SmtpNetworkError('SMTP server sent an excessively long response line.'),
      );
    }
  };

  private readonly onError = (err: Error) => {
    const wrapped = isTlsSocketError(err)
      ? new SmtpTlsError(`TLS connection error: ${sanitizeServerText(err.message)}`)
      : new SmtpNetworkError(
          `SMTP socket error: ${sanitizeServerText(err.message)}`,
          false,
          typeof (err as NodeJS.ErrnoException).code === 'string'
            ? (err as NodeJS.ErrnoException).code
            : null,
        );
    this.failAll(wrapped);
  };

  private readonly onClose = () => {
    this.failAll(
      new SmtpNetworkError('SMTP server closed the connection unexpectedly.'),
    );
  };

  constructor(private readonly socket: net.Socket | tls.TLSSocket) {
    socket.on('data', this.onData);
    socket.on('error', this.onError);
    socket.on('close', this.onClose);
  }

  hasBufferedData(): boolean {
    return this.queuedLines.length > 0 || this.buffer.length > 0;
  }

  detach(): void {
    if (this.detached) return;
    this.detached = true;
    this.socket.removeListener('data', this.onData);
    this.socket.removeListener('error', this.onError);
    this.socket.removeListener('close', this.onClose);
    if (this.waiter) {
      const active = this.waiter;
      this.waiter = null;
      active.reject(new SmtpNetworkError('SMTP reader detached.'));
    }
  }

  async readReply(stage: TSmtpStage, timeoutMs: number): Promise<ISmtpReply> {
    const lines: string[] = [];
    let expectedCode: number | null = null;
    const deadline = Date.now() + timeoutMs;

    for (let count = 0; count < MAX_SMTP_REPLY_LINES; count += 1) {
      const remaining = deadline - Date.now();
      if (remaining <= 0) {
        throw new SmtpNetworkError(
          `Timed out waiting for SMTP response during ${stage}.`,
          true,
          'ETIMEDOUT',
        );
      }
      const line = await this.readLine(stage, remaining);
      const match = REPLY_LINE_PATTERN.exec(line);
      if (!match) {
        throw new SmtpNetworkError(
          `Malformed SMTP response during ${stage}: ${sanitizeServerText(line, 120)}`,
        );
      }
      const code = Number(match[1]);
      const separator = match[2] ?? ' ';
      const text = match[3] ?? '';

      if (expectedCode === null) {
        expectedCode = code;
      } else if (code !== expectedCode) {
        throw new SmtpNetworkError(
          `Inconsistent multi-line SMTP response codes (${expectedCode} vs ${code}) during ${stage}.`,
        );
      }

      lines.push(text);
      if (separator !== '-') {
        const joined = lines
          .map((item) => item.trim())
          .filter((item) => item.length > 0)
          .join(' ');
        const enhancedMatch = ENHANCED_CODE_PATTERN.exec(joined);
        return {
          statusCode: expectedCode,
          enhancedCode: enhancedMatch ? enhancedMatch[1] : null,
          lines,
          text: sanitizeServerText(joined),
        };
      }
    }

    throw new SmtpNetworkError(
      `SMTP server sent more than ${MAX_SMTP_REPLY_LINES} continuation lines during ${stage}.`,
    );
  }

  private readLine(stage: TSmtpStage, timeoutMs: number): Promise<string> {
    if (this.queuedLines.length > 0) {
      return Promise.resolve(this.queuedLines.shift()!);
    }
    if (this.terminalError) {
      return Promise.reject(this.terminalError);
    }
    return new Promise<string>((resolve, reject) => {
      const timer = setTimeout(() => {
        if (this.waiter) {
          this.waiter = null;
        }
        reject(
          new SmtpNetworkError(
            `Timed out waiting for SMTP response during ${stage}.`,
            true,
            'ETIMEDOUT',
          ),
        );
      }, timeoutMs);

      this.waiter = {
        resolve: (line) => {
          clearTimeout(timer);
          resolve(line);
        },
        reject: (err) => {
          clearTimeout(timer);
          reject(err);
        },
      };
    });
  }

  private failAll(error: Error): void {
    if (!this.terminalError) {
      this.terminalError = error;
    }
    if (this.waiter) {
      const active = this.waiter;
      this.waiter = null;
      active.reject(this.terminalError);
    }
  }
}

function writeSocketWithTimeout(
  socket: net.Socket | tls.TLSSocket,
  payload: string,
  timeoutMs: number,
  stage: TSmtpStage,
): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      reject(
        new SmtpNetworkError(
          `Timed out sending SMTP ${stage} data.`,
          true,
          'ETIMEDOUT',
        ),
      );
    }, timeoutMs);

    socket.write(payload, 'utf8', (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (err) {
        reject(
          isTlsSocketError(err)
            ? new SmtpTlsError(`TLS write error during ${stage}: ${sanitizeServerText(err.message)}`)
            : new SmtpNetworkError(
                `SMTP write failed during ${stage}: ${sanitizeServerText(err.message)}`,
              ),
        );
        return;
      }
      resolve();
    });
  });
}

/**
 * Selects a safe RFC 5321 §4.1.1.1 / §4.1.3 EHLO client identity without
 * impersonating the sender's email domain:
 * 1. `os.hostname()` when it is a valid non-local FQDN.
 * 2. The connecting socket's local address literal (`[10.0.0.5]` or `[IPv6:...]`).
 * 3. `[127.0.0.1]` as a last-resort fallback.
 */
export function resolveEhloIdentity(
  localAddress: string | undefined,
  rawHostname?: string,
): string {
  const fqdn = parseEhloFqdn(rawHostname);
  if (fqdn !== null) {
    return fqdn;
  }
  const literal = formatEhloAddressLiteral(localAddress);
  if (literal !== null) {
    return literal;
  }
  return FALLBACK_EHLO_LITERAL;
}

function parseEhloFqdn(rawHostname: string | undefined): string | null {
  if (typeof rawHostname !== 'string') {
    return null;
  }
  const trimmed = rawHostname.trim();
  if (trimmed.length === 0 || EHLO_CONTROL_OR_SPACE_PATTERN.test(trimmed)) {
    return null;
  }
  const withoutTrailingDot = trimmed.endsWith('.')
    ? trimmed.slice(0, -1)
    : trimmed;
  if (
    withoutTrailingDot.length === 0 ||
    net.isIP(withoutTrailingDot) !== 0
  ) {
    return null;
  }
  const ascii = EHLO_NON_ASCII_PATTERN.test(withoutTrailingDot)
    ? domainToASCII(withoutTrailingDot)
    : withoutTrailingDot.toLowerCase();
  if (
    ascii.length === 0 ||
    ascii.length > MAX_HOST_LENGTH ||
    net.isIP(ascii) !== 0
  ) {
    return null;
  }
  const labels = ascii.split('.');
  if (labels.length < 2) {
    return null;
  }
  for (const label of labels) {
    if (!EHLO_HOSTNAME_LABEL_PATTERN.test(label)) {
      return null;
    }
  }
  const tld = labels[labels.length - 1];
  if (!EHLO_TLD_PATTERN.test(tld) || LOCAL_ONLY_TLDS.has(tld)) {
    return null;
  }
  return ascii;
}

function formatEhloAddressLiteral(
  localAddress: string | undefined,
): string | null {
  if (typeof localAddress !== 'string') {
    return null;
  }
  const withoutZone = localAddress.split('%')[0].trim();
  if (withoutZone.length === 0) {
    return null;
  }
  const mappedMatch = IPV4_MAPPED_IPV6_PATTERN.exec(withoutZone);
  if (mappedMatch && net.isIPv4(mappedMatch[1])) {
    return `[${mappedMatch[1]}]`;
  }
  if (net.isIPv4(withoutZone)) {
    return `[${withoutZone}]`;
  }
  if (net.isIPv6(withoutZone)) {
    return `[IPv6:${withoutZone}]`;
  }
  return null;
}

/** RFC 6066 forbids IP literals in TLS SNI; omit servername for IPv4/IPv6 hosts. */
function tlsServernameFor(host: string): string | undefined {
  return net.isIP(host) === 0 ? host : undefined;
}

export function parseEhloCapabilities(lines: readonly string[]): ISmtpCapabilities {
  let supportsStarttls = false;
  const authMechanisms = new Set<string>();

  for (let i = 1; i < lines.length; i += 1) {
    const trimmed = lines[i].trim();
    if (STARTTLS_CAPABILITY_PATTERN.test(trimmed)) {
      supportsStarttls = true;
      continue;
    }
    const authMatch = AUTH_CAPABILITY_PATTERN.exec(trimmed);
    if (authMatch) {
      for (const token of authMatch[1].trim().split(/\s+/)) {
        if (token.length > 0) {
          authMechanisms.add(token.toUpperCase());
        }
      }
    }
  }

  return { supportsStarttls, authMechanisms };
}

function extractGreetingHost(firstLine: string): string | null {
  const token = firstLine.trim().split(/\s+/)[0] ?? '';
  if (token.length === 0 || token.length > 128) {
    return null;
  }
  return sanitizeServerText(token, 128);
}

function wrapTlsError(err: Error, host: string, port: number): SmtpTlsError {
  const code =
    typeof (err as NodeJS.ErrnoException).code === 'string'
      ? (err as NodeJS.ErrnoException).code!
      : null;
  const raw = sanitizeServerText(err.message);
  if (
    code === 'ERR_SSL_WRONG_VERSION_NUMBER' ||
    /wrong version number/i.test(raw)
  ) {
    return new SmtpTlsError(
      `TLS handshake failed with ${host}:${port} (${raw}). Check Encryption mode: use STARTTLS for port 587 and Implicit TLS for port 465.`,
      code,
    );
  }
  return new SmtpTlsError(
    `TLS connection to ${host}:${port} failed: ${raw}.`,
    code,
  );
}

function wrapSocketError(
  err: Error,
  stage: TSmtpStage,
  host: string,
  port: number,
): Error {
  if (isTlsSocketError(err)) {
    return wrapTlsError(err, host, port);
  }
  const code =
    typeof (err as NodeJS.ErrnoException).code === 'string'
      ? (err as NodeJS.ErrnoException).code!
      : null;
  if (code === 'ECONNREFUSED') {
    return new SmtpNetworkError(
      `Connection refused by SMTP server ${host}:${port}. Check the host, port, and firewall rules.`,
      false,
      code,
    );
  }
  if (code === 'ENOTFOUND' || code === 'EAI_AGAIN') {
    return new SmtpNetworkError(
      `Could not resolve SMTP host "${host}" (${code}). Check the hostname and DNS configuration.`,
      false,
      code,
    );
  }
  if (code === 'ETIMEDOUT') {
    return new SmtpNetworkError(
      `Timed out connecting to SMTP server ${host}:${port}.`,
      true,
      code,
    );
  }
  return new SmtpNetworkError(
    `SMTP connection error at ${stage} (${host}:${port}): ${sanitizeServerText(err.message)}.`,
    false,
    code,
  );
}
