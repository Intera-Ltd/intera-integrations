import type {
  TMessagingSendFailureKind,
  TMessagingTransportFailureReason,
} from './types';

export type TSmtpStage =
  | 'connect'
  | 'greeting'
  | 'ehlo'
  | 'starttls'
  | 'auth'
  | 'mail_from'
  | 'rcpt_to'
  | 'data_cmd'
  | 'data_body'
  | 'quit';

/** Misconfigured transport settings detected locally before dialing SMTP. */
export class EmailSettingsError extends Error {
  constructor(
    message: string,
    public readonly reason: Extract<
      TMessagingTransportFailureReason,
      'address_invalid' | 'credentials_invalid'
    >,
  ) {
    super(message);
    this.name = 'EmailSettingsError';
  }
}

/** TLS handshake, certificate verification, or mandatory STARTTLS failure. */
export class SmtpTlsError extends Error {
  constructor(
    message: string,
    public readonly code: string | null = null,
  ) {
    super(message);
    this.name = 'SmtpTlsError';
  }
}

/** Network, DNS, connection drop, or timeout failure. */
export class SmtpNetworkError extends Error {
  constructor(
    message: string,
    public readonly timedOut: boolean = false,
    public readonly code: string | null = null,
  ) {
    super(message);
    this.name = 'SmtpNetworkError';
  }
}

/** SMTP server rejected a command with an unexpected 4xx/5xx reply. */
export class SmtpResponseError extends Error {
  constructor(
    public readonly stage: TSmtpStage,
    public readonly statusCode: number,
    public readonly enhancedCode: string | null,
    public readonly serverMessage: string,
  ) {
    const codePart = enhancedCode
      ? `${statusCode} ${enhancedCode}`
      : String(statusCode);
    const detail = serverMessage.length > 0 ? `: ${serverMessage}` : '';
    super(`SMTP ${stage} failed (${codePart})${detail}`);
    this.name = 'SmtpResponseError';
  }
}

const TLS_ERROR_CODES: ReadonlySet<string> = new Set([
  'UNABLE_TO_VERIFY_LEAF_SIGNATURE',
  'SELF_SIGNED_CERT_IN_CHAIN',
  'DEPTH_ZERO_SELF_SIGNED_CERT',
  'CERT_HAS_EXPIRED',
  'CERT_NOT_YET_VALID',
  'CERT_REVOKED',
  'CERT_UNTRUSTED',
  'CERT_REJECTED',
  'CERT_SIGNATURE_FAILURE',
  'UNABLE_TO_GET_ISSUER_CERT',
  'UNABLE_TO_GET_ISSUER_CERT_LOCALLY',
  'UNABLE_TO_GET_CRL',
  'HOSTNAME_MISMATCH',
  'ERR_TLS_CERT_ALTNAME_INVALID',
]);

const AUTH_PERMANENT_STATUS_CODES: ReadonlySet<number> = new Set([
  530, 534, 535, 538,
]);

const RATE_LIMIT_TEXT_PATTERN =
  /rate.?limit|too many|throttl|quota|try again later/i;

/** Returns true if a Node/OpenSSL socket error indicates a TLS or certificate failure. */
export function isTlsSocketError(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) {
    return false;
  }
  const code = (error as { code?: unknown }).code;
  if (typeof code === 'string') {
    if (
      TLS_ERROR_CODES.has(code) ||
      code.startsWith('ERR_TLS_') ||
      code.startsWith('ERR_SSL_') ||
      code.startsWith('ERR_CERT_')
    ) {
      return true;
    }
  }
  const message = error instanceof Error ? error.message : '';
  return (
    /certificate|self.?signed|wrong version number|tlsv1|ssl routines|altnames|hostname\/ip does not match/i.test(
      message,
    )
  );
}

/**
 * Strips any occurrence of configured secret values (raw or base64-encoded)
 * from an error message so credentials can never leak into UI or logs.
 */
export function redactSecrets(
  text: string,
  secrets: readonly (string | null | undefined)[],
): string {
  let sanitized = text;
  for (const secret of secrets) {
    if (typeof secret !== 'string' || secret.length === 0) {
      continue;
    }
    sanitized = sanitized.split(secret).join('[REDACTED]');
    const encoded = Buffer.from(secret, 'utf8').toString('base64');
    if (encoded.length >= 6) {
      sanitized = sanitized.split(encoded).join('[REDACTED]');
    }
  }
  return sanitized;
}

/** Removes control characters and bounds raw SMTP response text shown in errors. */
export function sanitizeServerText(text: string, maxLength = 240): string {
  const cleaned = text
    .replace(/[\u0000-\u001F\u007F]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (cleaned.length <= maxLength) {
    return cleaned;
  }
  return `${cleaned.slice(0, maxLength - 1)}…`;
}

/** Clear, actionable, secret-free error description for UI and audit logs. */
export function describeEmailError(
  error: unknown,
  secrets: readonly (string | null | undefined)[] = [],
): string {
  const raw = describeRawEmailError(error);
  return redactSecrets(raw, secrets);
}

function describeRawEmailError(error: unknown): string {
  if (
    error instanceof EmailSettingsError ||
    error instanceof SmtpTlsError ||
    error instanceof SmtpNetworkError
  ) {
    return error.message;
  }
  if (!(error instanceof SmtpResponseError)) {
    return error instanceof Error ? error.message : String(error);
  }

  const { stage, statusCode, enhancedCode, serverMessage } = error;
  const codeLabel = enhancedCode
    ? `${statusCode} ${enhancedCode}`
    : String(statusCode);
  const detail = serverMessage ? ` (${sanitizeServerText(serverMessage)})` : '';

  if (
    stage === 'auth' &&
    (AUTH_PERMANENT_STATUS_CODES.has(statusCode) || statusCode >= 500)
  ) {
    return `SMTP authentication failed (${codeLabel}). Check the SMTP username, password or App Password, and server AUTH policy${detail}.`;
  }
  if (statusCode === 530) {
    return `SMTP server requires authentication (${codeLabel}). Switch Authentication to Password and provide valid credentials${detail}.`;
  }
  if (stage === 'mail_from' && statusCode >= 500) {
    return `SMTP server rejected the sender address (${codeLabel}). Verify Sender email and account send-as permissions${detail}.`;
  }
  if (stage === 'rcpt_to' && statusCode >= 500) {
    return `SMTP server rejected the recipient address (${codeLabel}). Check the recipient email address in notification settings${detail}.`;
  }
  if (statusCode >= 400 && statusCode < 500) {
    return `SMTP temporary error at ${stage} (${codeLabel}). Delivery will be retried${detail}.`;
  }
  return `SMTP server rejected ${stage} (${codeLabel})${detail}.`;
}

/**
 * Failure reason code for Core to localize connection-test errors; English
 * text from {@link describeEmailError} stays the fallback.
 */
export function emailFailureReason(
  error: unknown,
): TMessagingTransportFailureReason | null {
  if (error instanceof EmailSettingsError) {
    return error.reason;
  }
  if (error instanceof SmtpTlsError) {
    return 'tls_error';
  }
  if (error instanceof SmtpNetworkError) {
    return error.timedOut ? 'timeout' : 'unreachable';
  }
  if (!(error instanceof SmtpResponseError)) {
    return null;
  }
  const { stage, statusCode, enhancedCode, serverMessage } = error;
  if (
    AUTH_PERMANENT_STATUS_CODES.has(statusCode) ||
    (stage === 'auth' && statusCode >= 500)
  ) {
    return 'credentials_rejected';
  }
  if (
    statusCode === 421 &&
    (RATE_LIMIT_TEXT_PATTERN.test(serverMessage) ||
      enhancedCode === '4.7.0' ||
      enhancedCode === '4.7.1')
  ) {
    return 'rate_limited';
  }
  return null;
}

/**
 * Classifies a `sendMessage` failure for Core's delivery worker
 * (`delivery-failure-plan.util.ts`):
 * - `permanent` marks the ENTIRE transport broken immediately: used ONLY for
 *   transport-level misconfiguration (bad settings, TLS/STARTTLS failure,
 *   AUTH 530/534/535/538, 5xx on MAIL FROM, or 530 auth-required).
 * - `recipient` marks only the individual user's channel and keeps the
 *   transport healthy: used for 5xx rejections on RCPT TO (550/551/553/554 or
 *   5.1.x / 5.2.x), except 530.
 * - `temporary` retries on Core's schedule: used for network errors, timeouts,
 *   4xx replies (421/450/451/452), and DATA-stage failures.
 */
export function classifyEmailFailure(
  error: unknown,
): TMessagingSendFailureKind {
  if (error instanceof EmailSettingsError || error instanceof SmtpTlsError) {
    return 'permanent';
  }
  if (error instanceof SmtpNetworkError) {
    return 'temporary';
  }
  if (!(error instanceof SmtpResponseError)) {
    return 'temporary';
  }

  const { stage, statusCode } = error;

  if (statusCode >= 400 && statusCode < 500) {
    return 'temporary';
  }

  if (statusCode === 530) {
    return 'permanent';
  }

  if (stage === 'auth') {
    return statusCode >= 500 ? 'permanent' : 'temporary';
  }

  if (stage === 'mail_from') {
    return statusCode >= 500 ? 'permanent' : 'temporary';
  }

  if (stage === 'rcpt_to') {
    return statusCode >= 500 ? 'recipient' : 'temporary';
  }

  if (stage === 'starttls') {
    return 'permanent';
  }

  // Greeting / EHLO / DATA 5xx: avoid marking the whole transport broken on
  // single-message DATA rejections (e.g. 552 size or content policy).
  return 'temporary';
}
