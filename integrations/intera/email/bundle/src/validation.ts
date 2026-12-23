import net from 'node:net';
import {
  DEFAULT_EHLO_DOMAIN,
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
  ehloDomain: string;
}

// ASCII control chars (including CR, LF, NUL) must never enter SMTP commands or headers.
const CONTROL_CHAR_PATTERN = /[\u0000-\u001F\u007F]/;
const WHITESPACE_PATTERN = /\s/;
const HOSTNAME_LABEL_PATTERN = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?$/;
const EMAIL_LOCAL_PATTERN = /^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+$/;
const EMAIL_TLD_PATTERN = /^[A-Za-z]{2,63}$/;

/** Validates a single email address; rejects CRLF, whitespace, angle brackets, and malformed domains. */
export function isValidEmailAddress(value: string): boolean {
  if (
    value.length === 0 ||
    value.length > MAX_EMAIL_LENGTH ||
    CONTROL_CHAR_PATTERN.test(value) ||
    WHITESPACE_PATTERN.test(value)
  ) {
    return false;
  }
  const atIndex = value.indexOf('@');
  if (atIndex <= 0 || atIndex !== value.lastIndexOf('@')) {
    return false;
  }
  const local = value.slice(0, atIndex);
  const domain = value.slice(atIndex + 1);
  if (
    local.length === 0 ||
    local.length > MAX_EMAIL_LOCAL_LENGTH ||
    domain.length === 0 ||
    domain.length > MAX_EMAIL_DOMAIN_LENGTH
  ) {
    return false;
  }
  if (
    local.startsWith('.') ||
    local.endsWith('.') ||
    local.includes('..') ||
    !EMAIL_LOCAL_PATTERN.test(local)
  ) {
    return false;
  }
  const labels = domain.split('.');
  if (labels.length < 2) {
    return false;
  }
  for (const label of labels) {
    if (!HOSTNAME_LABEL_PATTERN.test(label)) {
      return false;
    }
  }
  const tld = labels[labels.length - 1];
  return EMAIL_TLD_PATTERN.test(tld);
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
  const labels = normalized.split('.');
  if (
    normalized.length === 0 ||
    labels.some((label) => !HOSTNAME_LABEL_PATTERN.test(label))
  ) {
    throw new EmailSettingsError(
      'SMTP host is not a valid hostname or IP address.',
      'address_invalid',
    );
  }
  return normalized;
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

  const ehloDomain = extractEhloDomain(fromEmail);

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
    ehloDomain,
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
    const email = rawProfileEmail.trim();
    if (!isValidEmailAddress(email)) {
      return {
        ok: false,
        error:
          'Your INTERA profile email is not a valid email address. Update your profile email or enter an address manually.',
      };
    }
    return { ok: true, email };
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
  const email = rawManual.trim();
  if (!isValidEmailAddress(email)) {
    return {
      ok: false,
      error:
        'Notification email address is not a valid email address. Check the address in your profile notification settings.',
    };
  }
  return { ok: true, email };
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
  const email = raw.trim();
  if (!isValidEmailAddress(email)) {
    throw new EmailSettingsError(
      `${fieldLabel} is not a valid email address.`,
      'address_invalid',
    );
  }
  return email;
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
  if (!isValidEmailAddress(trimmed)) {
    throw new EmailSettingsError(
      `${fieldLabel} is not a valid email address.`,
      'address_invalid',
    );
  }
  return trimmed;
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

function extractEhloDomain(email: string): string {
  const atIndex = email.lastIndexOf('@');
  const domain = atIndex >= 0 ? email.slice(atIndex + 1).toLowerCase() : '';
  return domain.length > 0 && domain.length <= MAX_HOST_LENGTH
    ? domain
    : DEFAULT_EHLO_DOMAIN;
}
