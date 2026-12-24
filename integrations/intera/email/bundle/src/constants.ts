import type { TMessagingMessageSeverity } from './types';

export const INTEGRATION_ID = 'email-transport';
export const INTEGRATION_NAME = 'Email (SMTP)';
export const INTEGRATION_CONTRACT = 2;
export const ICON_FILE = 'assets/icon.svg';
export const INTEGRATION_VERSION = '1.1.0';
export const DIRECT_API_KIND = 'direct_api';
export const DEFAULT_CACHE_TTL_SEC = 60;

export const EMAIL_PROVIDER_KEY = 'email';

// Transport settings (entered by the administrator).
export const SMTP_HOST_SETTING = 'smtp_host';
export const SMTP_PORT_SETTING = 'smtp_port';
export const SMTP_SECURITY_SETTING = 'smtp_security';
export const SMTP_AUTH_TYPE_SETTING = 'smtp_auth_type';
export const SMTP_USERNAME_SETTING = 'smtp_username';
export const SMTP_PASSWORD_SETTING = 'smtp_password';
export const FROM_EMAIL_SETTING = 'from_email';
export const FROM_NAME_SETTING = 'from_name';
export const REPLY_TO_SETTING = 'reply_to';
export const SUBJECT_PREFIX_SETTING = 'subject_prefix';

// Recipient settings (entered by each user in their profile).
export const USE_PROFILE_EMAIL_SETTING = 'use_profile_email';
export const EMAIL_ADDRESS_SETTING = 'email_address';

export const SMTP_SECURITY_STARTTLS = 'starttls';
export const SMTP_SECURITY_TLS = 'tls';
export type TSmtpSecurityMode =
  | typeof SMTP_SECURITY_STARTTLS
  | typeof SMTP_SECURITY_TLS;

export const SMTP_AUTH_PASSWORD = 'password';
export const SMTP_AUTH_NONE = 'none';
export type TSmtpAuthType =
  | typeof SMTP_AUTH_PASSWORD
  | typeof SMTP_AUTH_NONE;

export const DEFAULT_SMTP_PORT = 587;
export const IMPLICIT_TLS_SMTP_PORT = 465;
export const DEFAULT_FROM_NAME = 'INTERA Notifications';
export const DEFAULT_SUBJECT_PREFIX = '[INTERA]';
export const DEFAULT_MESSAGE_ID_DOMAIN = 'intera.local';
export const FALLBACK_EHLO_LITERAL = '[127.0.0.1]';

export const MIN_TCP_PORT = 1;
export const MAX_TCP_PORT = 65_535;
export const MAX_EMAIL_LENGTH = 254;
export const MAX_EMAIL_LOCAL_LENGTH = 64;
export const MAX_EMAIL_DOMAIN_LENGTH = 253;
export const MAX_HOST_LENGTH = 253;
export const MAX_HEADER_TEXT_LENGTH = 200;

/**
 * Total time budget for a single hook call (`testTransport` / `sendMessage`),
 * leaving headroom under Core's 30 s timeout so Core does not race an
 * in-flight SMTP delivery and produce duplicates.
 */
export const HOOK_BUDGET_MS = 25_000;
/** Upper bound on a single SMTP socket connect / TLS handshake / command step. */
export const STEP_TIMEOUT_MS = 12_000;
/** Best-effort grace timeout for closing QUIT after a completed session. */
export const QUIT_TIMEOUT_MS = 2_000;

/** Guardrails against runaway or malformed SMTP server responses. */
export const MAX_SMTP_LINE_BYTES = 16_384;
export const MAX_SMTP_REPLY_LINES = 128;

export const MIN_TLS_VERSION = 'TLSv1.2' as const;

export const OPEN_IN_INTERA_LABEL = 'Open in INTERA';

export const SEVERITY_STYLES: Readonly<
  Record<
    TMessagingMessageSeverity,
    {
      subjectTag: string;
      badgeLabel: string;
      accentColor: string;
      textColor: string;
    }
  >
> = {
  info: {
    subjectTag: 'INFO',
    badgeLabel: 'INFO NOTIFICATION',
    accentColor: '#2563EB',
    textColor: '#1D4ED8',
  },
  warning: {
    subjectTag: 'WARNING',
    badgeLabel: 'WARNING NOTIFICATION',
    accentColor: '#D97706',
    textColor: '#B45309',
  },
  critical: {
    subjectTag: 'CRITICAL',
    badgeLabel: 'CRITICAL NOTIFICATION',
    accentColor: '#DC2626',
    textColor: '#B91C1C',
  },
};
