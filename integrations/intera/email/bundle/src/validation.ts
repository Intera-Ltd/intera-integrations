import net from 'node:net';
import { domainToASCII } from 'node:url';
import {
  EMAIL_ADDRESS_SETTING,
  FROM_EMAIL_SETTING,
  FROM_NAME_SETTING,
  MAX_EMAIL_DOMAIN_LENGTH,
  MAX_EMAIL_LENGTH,
  MAX_EMAIL_LOCAL_LENGTH,
  MAX_HEADER_TEXT_LENGTH,
  MAX_HOST_LENGTH,
  MAX_TCP_PORT,
  MIN_TCP_PORT,
  REPLY_TO_SETTING,
  SMTP_AUTH_NONE,
  SMTP_AUTH_PASSWORD,
  SMTP_AUTH_TYPE_SETTING,
  SMTP_HOST_SETTING,
  SMTP_PASSWORD_SETTING,
  SMTP_PORT_SETTING,
  SMTP_SECURITY_SETTING,
  SMTP_SECURITY_STARTTLS,
  SMTP_SECURITY_TLS,
  SMTP_USERNAME_SETTING,
  SUBJECT_PREFIX_SETTING,
  USE_PROFILE_EMAIL_SETTING,
  type TSmtpAuthType,
  type TSmtpSecurityMode,
} from './constants';
import { EmailSettingsError } from './errors';
import type {
  IMessagingRecipientContext,
  TMessagingTransportSettings,
} from './types';

export interface ISmtpConnectionConfig {
  host: string;
  port: number;
  security: TSmtpSecurityMode;
  authType: TSmtpAuthType;
  username: string | null;
  password: string | null;
  fromEmail: string;
  fromName: string | null;
  replyTo: string | null;
  subjectPrefix: string | null;
}

// ASCII control chars (including CR, LF, NUL) must never enter SMTP commands or headers.
const CONTROL_CHAR_PATTERN = /[\u0000-\u001F\u007F]/;
const WHITESPACE_PATTERN = /\s/;
const NON_ASCII_PATTERN = /[^\x00-\x7F]/;
const HOSTNAME_LABEL_PATTERN = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?$/;
const EMAIL_LOCAL_PATTERN = /^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+$/;
const EMAIL_TLD_PATTERN = /^(?:[A-Za-z]{2,63}|xn--[A-Za-z0-9-]{1,59})$/;

type TEmailParseResult =
  | { ok: true; email: string }
  | { ok: false; kind: 'control_chars' | 'non_ascii_local' | 'invalid' };

/**
 * Validates an email address and normalizes internationalized domain names
 * (IDN) to ASCII punycode via `url.domainToASCII`. Rejects control characters,
 * whitespace, non-ASCII local parts (SMTPUTF8 is not supported), and malformed
 * domains.
 */
export function normalizeEmailAddress(value: string): string | null {
  const parsed = parseEmailAddress(value);
  return parsed.ok ? parsed.email : null;
}

/** Validates a single email address, including punycode and Unicode IDN domains. */
export function isValidEmailAddress(value: string): boolean {
  return parseEmailAddress(value).ok;
}

function parseEmailAddress(value: string): TEmailParseResult {
  if (CONTROL_CHAR_PATTERN.test(value)) {
    return { ok: false, kind: 'control_chars' };
  }
  if (value.length === 0 || WHITESPACE_PATTERN.test(value)) {
    return { ok: false, kind: 'invalid' };
  }
  const atIndex = value.indexOf('@');
  if (atIndex <= 0 || atIndex !== value.lastIndexOf('@')) {
    return { ok: false, kind: 'invalid' };
  }
  const local = value.slice(0, atIndex);
  const rawDomain = value.slice(atIndex + 1);
  if (NON_ASCII_PATTERN.test(local)) {
    return { ok: false, kind: 'non_ascii_local' };
  }
  if (
    local.length === 0 ||
    local.length > MAX_EMAIL_LOCAL_LENGTH ||
    rawDomain.length === 0
  ) {
    return { ok: false, kind: 'invalid' };
  }
  if (
    local.startsWith('.') ||
    local.endsWith('.') ||
    local.includes('..') ||
    !EMAIL_LOCAL_PATTERN.test(local)
  ) {
    return { ok: false, kind: 'invalid' };
  }
  if (
    rawDomain.startsWith('.') ||
    rawDomain.endsWith('.') ||
    rawDomain.includes('..')
  ) {
    return { ok: false, kind: 'invalid' };
  }
  const asciiDomain = domainToASCII(rawDomain);
  if (
    asciiDomain.length === 0 ||
    asciiDomain.length > MAX_EMAIL_DOMAIN_LENGTH
  ) {
    return { ok: false, kind: 'invalid' };
  }
  const normalized = `${local}@${asciiDomain}`;
  if (normalized.length > MAX_EMAIL_LENGTH) {
    return { ok: false, kind: 'invalid' };
  }
  const labels = asciiDomain.split('.');
  if (labels.length < 2) {
    return { ok: false, kind: 'invalid' };
  }
  for (const label of labels) {
    if (!HOSTNAME_LABEL_PATTERN.test(label)) {
      return { ok: false, kind: 'invalid' };
    }
  }
  const tld = labels[labels.length - 1];
  if (!EMAIL_TLD_PATTERN.test(tld)) {
    return { ok: false, kind: 'invalid' };
  }
  return { ok: true, email: normalized };
}

/** Validates an SMTP hostname or IPv4/IPv6 literal (no scheme, path, port, whitespace, or control chars). */
export function parseSmtpHost(raw: unknown): string {
  if (typeof raw !== 'string') {
    throw new EmailSettingsError('SMTP host is required.', 'address_invalid');
  }
  if (CONTROL_CHAR_PATTERN.test(raw)) {
    throw new EmailSettingsError(
      'SMTP host contains invalid control characters.',
      'address_invalid',
    );
  }
  const trimmed = raw.trim();
  if (trimmed.length === 0) {
    throw new EmailSettingsError('SMTP host is required.', 'address_invalid');
  }
  // Reject URLs (`smtp://...`, `https://...`), embedded ports, slashes, or whitespace.
  if (
    trimmed.includes('://') ||
    trimmed.includes('/') ||
    WHITESPACE_PATTERN.test(trimmed) ||
    trimmed.length > MAX_HOST_LENGTH
  ) {
    throw new EmailSettingsError(
      'SMTP host must be a bare hostname or IP address without a scheme, path, or port.',
      'address_invalid',
    );
  }
  // Support bracketed IPv6 literals `[::1]` by stripping the brackets before net.isIP.
  const unbracketed =
    trimmed.startsWith('[') && trimmed.endsWith(']')
      ? trimmed.slice(1, -1)
      : trimmed;
  if (net.isIP(unbracketed) !== 0) {
    return unbracketed;
  }
  if (trimmed.includes(':')) {
    throw new EmailSettingsError(
      'SMTP host must not include a port number; use the SMTP port field instead.',
      'address_invalid',
    );
  }
  const normalized = trimmed.endsWith('.') ? trimmed.slice(0, -1) : trimmed;
  let asciiHost = normalized;
  if (NON_ASCII_PATTERN.test(normalized)) {
    asciiHost = domainToASCII(normalized);
    if (
      asciiHost.length === 0 ||
      asciiHost.length > MAX_HOST_LENGTH ||
      net.isIP(asciiHost) !== 0
    ) {
      throw new EmailSettingsError(
        'SMTP host is not a valid hostname or IP address.',
        'address_invalid',
      );
    }
  }
  const labels = asciiHost.split('.');
  if (
    asciiHost.length === 0 ||
    labels.some((label) => !HOSTNAME_LABEL_PATTERN.test(label))
  ) {
    throw new EmailSettingsError(
      'SMTP host is not a valid hostname or IP address.',
      'address_invalid',
    );
  }
  return asciiHost;
}

/** Validates an SMTP TCP port (integer 1..65535). */
export function parseSmtpPort(raw: unknown): number {
  const numeric =
    typeof raw === 'number'
      ? raw
      : typeof raw === 'string' && /^\s*\d+\s*$/.test(raw)
        ? Number(raw.trim())
        : Number.NaN;
  if (
    !Number.isInteger(numeric) ||
    numeric < MIN_TCP_PORT ||
    numeric > MAX_TCP_PORT
  ) {
    throw new EmailSettingsError(
      `SMTP port must be a whole number between ${MIN_TCP_PORT} and ${MAX_TCP_PORT}.`,
      'address_invalid',
    );
  }
  return numeric;
}

/** Parses and validates all global SMTP transport settings. */
export function parseSmtpConfig(
  settings: TMessagingTransportSettings,
): ISmtpConnectionConfig {
  const host = parseSmtpHost(settings[SMTP_HOST_SETTING]);
  const port = parseSmtpPort(settings[SMTP_PORT_SETTING]);

  const rawSecurity = settings[SMTP_SECURITY_SETTING];
  if (
    rawSecurity !== SMTP_SECURITY_STARTTLS &&
    rawSecurity !== SMTP_SECURITY_TLS
  ) {
    throw new EmailSettingsError(
      'SMTP encryption mode must be STARTTLS or Implicit TLS.',
      'address_invalid',
    );
  }

  const rawAuthType = settings[SMTP_AUTH_TYPE_SETTING];
  if (rawAuthType !== SMTP_AUTH_PASSWORD && rawAuthType !== SMTP_AUTH_NONE) {
    throw new EmailSettingsError(
      'SMTP authentication mode must be Password or None.',
      'credentials_invalid',
    );
  }

  let username: string | null = null;
  let password: string | null = null;
  if (rawAuthType === SMTP_AUTH_PASSWORD) {
    const rawUser = settings[SMTP_USERNAME_SETTING];
    const rawPass = settings[SMTP_PASSWORD_SETTING];
    if (typeof rawUser !== 'string' || rawUser.trim() === '') {
      throw new EmailSettingsError(
        'SMTP username is required when Password authentication is enabled.',
        'credentials_invalid',
      );
    }
    if (CONTROL_CHAR_PATTERN.test(rawUser)) {
      throw new EmailSettingsError(
        'SMTP username contains invalid control characters.',
        'credentials_invalid',
      );
    }
    if (typeof rawPass !== 'string' || rawPass.length === 0) {
      throw new EmailSettingsError(
        'SMTP password is required when Password authentication is enabled.',
        'credentials_invalid',
      );
    }
    if (CONTROL_CHAR_PATTERN.test(rawPass)) {
      throw new EmailSettingsError(
        'SMTP password contains invalid control characters.',
        'credentials_invalid',
      );
    }
    username = rawUser.trim();
    password = rawPass;
  }

  const fromEmail = parseRequiredEmailField(
    settings[FROM_EMAIL_SETTING],
    'Sender email',
  );
  const replyTo = parseOptionalEmailField(
    settings[REPLY_TO_SETTING],
    'Reply-To email',
  );
  const fromName = parseOptionalHeaderText(
    settings[FROM_NAME_SETTING],
    'Sender name',
  );
  const subjectPrefix = parseOptionalHeaderText(
    settings[SUBJECT_PREFIX_SETTING],
    'Subject prefix',
  );

  return {
    host,
    port,
    security: rawSecurity,
    authType: rawAuthType,
    username,
    password,
    fromEmail,
    fromName,
    replyTo,
    subjectPrefix,
  };
}

/**
 * Resolves the target recipient email address from `userSettings` and Core's
 * `recipient.email` context.
 *
 * When `use_profile_email` is omitted or `true`, uses `recipient.email` from
 * the user's INTERA profile; when `false`, uses the manual `email_address`.
 */
export function resolveRecipientEmail(
  userSettings: TMessagingTransportSettings,
  recipient: IMessagingRecipientContext | undefined,
): { ok: true; email: string } | { ok: false; error: string } {
  const useProfileEmail = userSettings[USE_PROFILE_EMAIL_SETTING] !== false;

  if (useProfileEmail) {
    const rawProfileEmail = recipient?.email;
    if (typeof rawProfileEmail !== 'string' || rawProfileEmail.trim() === '') {
      return {
        ok: false,
        error:
          'Your INTERA profile has no deliverable email address. Add an email to your profile or turn off "Use email address from my INTERA profile" and enter an address manually.',
      };
    }
    if (CONTROL_CHAR_PATTERN.test(rawProfileEmail)) {
      return {
        ok: false,
        error:
          'Your INTERA profile email contains invalid characters. Update your profile email or enter an address manually.',
      };
    }
    const parsed = parseEmailAddress(rawProfileEmail.trim());
    if (!parsed.ok) {
      if (parsed.kind === 'non_ascii_local') {
        return {
          ok: false,
          error:
            'Your INTERA profile email has a non-ASCII local part (before "@"), which is not supported over standard SMTP (SMTPUTF8). Update your profile email or enter an address with an ASCII local part manually.',
        };
      }
      return {
        ok: false,
        error:
          'Your INTERA profile email is not a valid email address. Update your profile email or enter an address manually.',
      };
    }
    return { ok: true, email: parsed.email };
  }

  const rawManual = userSettings[EMAIL_ADDRESS_SETTING];
  if (typeof rawManual !== 'string' || rawManual.trim() === '') {
    return {
      ok: false,
      error:
        'Notification email address is not configured yet. Enter an email address in your profile notification settings.',
    };
  }
  if (CONTROL_CHAR_PATTERN.test(rawManual)) {
    return {
      ok: false,
      error:
        'Notification email address contains invalid characters. Check the address in your profile notification settings.',
    };
  }
  const parsed = parseEmailAddress(rawManual.trim());
  if (!parsed.ok) {
    if (parsed.kind === 'non_ascii_local') {
      return {
        ok: false,
        error:
          'Notification email address local part (before "@") must use ASCII characters only; internationalized local parts (SMTPUTF8) are not supported.',
      };
    }
    return {
      ok: false,
      error:
        'Notification email address is not a valid email address. Check the address in your profile notification settings.',
    };
  }
  return { ok: true, email: parsed.email };
}

function parseRequiredEmailField(raw: unknown, fieldLabel: string): string {
  if (typeof raw !== 'string' || raw.trim() === '') {
    throw new EmailSettingsError(
      `${fieldLabel} is required.`,
      'address_invalid',
    );
  }
  if (CONTROL_CHAR_PATTERN.test(raw)) {
    throw new EmailSettingsError(
      `${fieldLabel} contains invalid control characters.`,
      'address_invalid',
    );
  }
  const parsed = parseEmailAddress(raw.trim());
  if (!parsed.ok) {
    if (parsed.kind === 'non_ascii_local') {
      throw new EmailSettingsError(
        `${fieldLabel} local part (before "@") must use ASCII characters only; internationalized local parts (SMTPUTF8) are not supported.`,
        'address_invalid',
      );
    }
    throw new EmailSettingsError(
      `${fieldLabel} is not a valid email address.`,
      'address_invalid',
    );
  }
  return parsed.email;
}

function parseOptionalEmailField(
  raw: unknown,
  fieldLabel: string,
): string | null {
  if (raw === undefined || raw === null) {
    return null;
  }
  if (typeof raw !== 'string') {
    throw new EmailSettingsError(
      `${fieldLabel} must be a valid email address.`,
      'address_invalid',
    );
  }
  if (CONTROL_CHAR_PATTERN.test(raw)) {
    throw new EmailSettingsError(
      `${fieldLabel} contains invalid control characters.`,
      'address_invalid',
    );
  }
  const trimmed = raw.trim();
  if (trimmed.length === 0) {
    return null;
  }
  const parsed = parseEmailAddress(trimmed);
  if (!parsed.ok) {
    if (parsed.kind === 'non_ascii_local') {
      throw new EmailSettingsError(
        `${fieldLabel} local part (before "@") must use ASCII characters only; internationalized local parts (SMTPUTF8) are not supported.`,
        'address_invalid',
      );
    }
    throw new EmailSettingsError(
      `${fieldLabel} is not a valid email address.`,
      'address_invalid',
    );
  }
  return parsed.email;
}

function parseOptionalHeaderText(
  raw: unknown,
  fieldLabel: string,
): string | null {
  if (raw === undefined || raw === null) {
    return null;
  }
  if (typeof raw !== 'string') {
    throw new EmailSettingsError(
      `${fieldLabel} must be a text string.`,
      'address_invalid',
    );
  }
  if (CONTROL_CHAR_PATTERN.test(raw)) {
    throw new EmailSettingsError(
      `${fieldLabel} must not contain line breaks or control characters.`,
      'address_invalid',
    );
  }
  const trimmed = raw.trim();
  if (trimmed.length === 0) {
    return null;
  }
  if (trimmed.length > MAX_HEADER_TEXT_LENGTH) {
    throw new EmailSettingsError(
      `${fieldLabel} must be at most ${MAX_HEADER_TEXT_LENGTH} characters.`,
      'address_invalid',
    );
  }
  return trimmed;
}
