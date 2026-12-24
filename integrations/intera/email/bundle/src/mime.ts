import crypto from 'node:crypto';
import {
  DEFAULT_MESSAGE_ID_DOMAIN,
  OPEN_IN_INTERA_LABEL,
  SEVERITY_STYLES,
} from './constants';
import type {
  IMessagingTransportMessage,
  TMessagingMessageSeverity,
} from './types';

export interface IEmailEnvelopeParams {
  fromEmail: string;
  fromName: string | null;
  replyTo: string | null;
  toEmail: string;
  subjectPrefix: string | null;
  message: IMessagingTransportMessage;
  now?: Date;
}

export interface IBuiltEmailMessage {
  messageId: string;
  subject: string;
  plainText: string;
  html: string;
  rawMessage: string;
}

export interface IEmailBodyOptions {
  hasReplyTo?: boolean;
}

const ASCII_PRINTABLE_PATTERN = /^[\x20-\x7E]*$/;
const RFC5322_SPECIALS_PATTERN = /[()<>@,;:\\".[\]]/;
const HEADER_CONTROL_CHAR_PATTERN = /[\u0000-\u001F\u007F]/;
const HEADER_CONTROL_CHARS_GLOBAL_PATTERN = /[\u0000-\u001F\u007F]+/g;

// RFC 2047 limits each encoded-word to 75 chars: "=?UTF-8?B?" (10) + "?=" (2) = 12,
// leaving 63 base64 chars -> floor(63 / 4) * 3 = 45 raw UTF-8 bytes per word.
const MAX_ENCODED_WORD_RAW_BYTES = 45;
const MIME_BASE64_LINE_LENGTH = 76;

const RFC5322_DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;
const RFC5322_MONTHS = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
] as const;

/** Strips CR, LF, NUL and other ASCII control characters to prevent SMTP header injection. */
export function sanitizeHeaderText(value: string): string {
  return value
    .replace(HEADER_CONTROL_CHARS_GLOBAL_PATTERN, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Encodes an unstructured header value (e.g. Subject) with RFC 2047 UTF-8 Base64
 * encoded-words whenever non-ASCII characters or `=?` sequences are present.
 */
export function encodeHeaderText(value: string): string {
  const clean = sanitizeHeaderText(value);
  if (clean.length === 0) {
    return '';
  }
  if (ASCII_PRINTABLE_PATTERN.test(clean) && !clean.includes('=?')) {
    return clean;
  }
  return encodeRfc2047Base64(clean);
}

/** Formats a RFC 5322 mailbox header (`Display Name <user@example.com>` or `<user@example.com>`). */
export function formatMailboxHeader(
  displayName: string | null,
  email: string,
): string {
  if (!displayName) {
    return `<${email}>`;
  }
  const clean = sanitizeHeaderText(displayName);
  if (clean.length === 0) {
    return `<${email}>`;
  }
  if (ASCII_PRINTABLE_PATTERN.test(clean) && !clean.includes('=?')) {
    if (RFC5322_SPECIALS_PATTERN.test(clean)) {
      const escaped = clean.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
      return `"${escaped}" <${email}>`;
    }
    return `${clean} <${email}>`;
  }
  return `${encodeRfc2047Base64(clean)} <${email}>`;
}

/** Formats a UTC timestamp in RFC 5322 Date header syntax. */
export function formatRfc5322Date(date: Date): string {
  const day = RFC5322_DAYS[date.getUTCDay()];
  const dd = String(date.getUTCDate()).padStart(2, '0');
  const month = RFC5322_MONTHS[date.getUTCMonth()];
  const year = date.getUTCFullYear();
  const hh = String(date.getUTCHours()).padStart(2, '0');
  const mm = String(date.getUTCMinutes()).padStart(2, '0');
  const ss = String(date.getUTCSeconds()).padStart(2, '0');
  return `${day}, ${dd} ${month} ${year} ${hh}:${mm}:${ss} +0000`;
}

/** Builds the email Subject line: `{prefix} [{SEVERITY}] {title}`. */
export function buildEmailSubject(
  subjectPrefix: string | null,
  severity: TMessagingMessageSeverity,
  title: string,
): string {
  const style = SEVERITY_STYLES[severity] ?? SEVERITY_STYLES.info;
  const parts: string[] = [];
  if (subjectPrefix) {
    const cleanPrefix = sanitizeHeaderText(subjectPrefix);
    if (cleanPrefix.length > 0) {
      parts.push(cleanPrefix);
    }
  }
  parts.push(`[${style.subjectTag}]`);
  const cleanTitle = sanitizeHeaderText(title);
  if (cleanTitle.length > 0) {
    parts.push(cleanTitle);
  }
  return parts.join(' ');
}

/** Accepts only valid `http:` or `https:` URLs without control characters. */
export function parseSafeNotificationLink(link: string | null): string | null {
  if (typeof link !== 'string' || HEADER_CONTROL_CHAR_PATTERN.test(link)) {
    return null;
  }
  const trimmed = link.trim();
  if (trimmed.length === 0) {
    return null;
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return null;
    }
    return parsed.toString();
  } catch {
    return null;
  }
}

/** Escapes HTML special characters so notification content is rendered strictly as text. */
export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** Builds the UTF-8 plain-text version of a notification email. */
export function buildPlainTextBody(
  message: IMessagingTransportMessage,
  options?: IEmailBodyOptions,
): string {
  const style = SEVERITY_STYLES[message.severity] ?? SEVERITY_STYLES.info;
  const safeLink = parseSafeNotificationLink(message.link);
  const title = sanitizeHeaderText(message.title);
  const text = normalizeBodyNewlines(message.text).trim();
  const automatedNotice = formatAutomatedFooterLine(options?.hasReplyTo === true);

  const sections: string[] = [`[${style.subjectTag}] ${title}`];
  if (text.length > 0) {
    sections.push(text);
  }
  if (safeLink !== null) {
    sections.push(`${OPEN_IN_INTERA_LABEL}: ${safeLink}`);
  }
  sections.push(
    '---\n' +
      `${automatedNotice}\n` +
      'Manage your notification preferences in your INTERA profile.',
  );
  return sections.join('\n\n');
}

/**
 * Builds the UTF-8 HTML notification body using an inline-styled, mobile-safe
 * table layout with severity color stripe, escaped text, optional navigation
 * link, and no JavaScript, forms, or external images/tracking pixels.
 */
export function buildHtmlBody(
  message: IMessagingTransportMessage,
  options?: IEmailBodyOptions,
): string {
  const style = SEVERITY_STYLES[message.severity] ?? SEVERITY_STYLES.info;
  const safeLink = parseSafeNotificationLink(message.link);
  const escapedTitle = escapeHtml(sanitizeHeaderText(message.title));
  const bodyHtml = renderEscapedParagraphs(message.text);
  const automatedNotice = formatAutomatedFooterLine(options?.hasReplyTo === true);

  const linkBlock =
    safeLink !== null
      ? `<tr>
          <td style="padding:20px 28px 8px 28px;">
            <a href="${escapeHtml(safeLink)}" target="_blank" rel="noopener noreferrer" style="display:inline-block;padding:11px 22px;background-color:#162336;color:#FFFFFF;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;font-size:14px;font-weight:600;text-decoration:none;border-radius:6px;">${escapeHtml(OPEN_IN_INTERA_LABEL)}</a>
          </td>
        </tr>`
      : '';

  return [
    '<!DOCTYPE html>',
    '<html lang="en">',
    '<head>',
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width,initial-scale=1.0">',
    `<title>${escapedTitle}</title>`,
    '</head>',
    '<body style="margin:0;padding:0;background-color:#F1F5F9;font-family:-apple-system,BlinkMacSystemFont,\'Segoe UI\',Roboto,Helvetica,Arial,sans-serif;color:#1E293B;">',
    '<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background-color:#F1F5F9;padding:24px 12px;">',
    '<tr>',
    '<td align="center">',
    '<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="max-width:600px;background-color:#FFFFFF;border-radius:8px;overflow:hidden;border:1px solid #E2E8F0;">',
    '<tr>',
    '<td style="background-color:#162336;padding:22px 28px;">',
    '<div style="font-size:22px;font-weight:700;color:#FFFFFF;letter-spacing:-0.02em;line-height:1.2;">intera.</div>',
    '<div style="font-size:13px;color:#94A3B8;margin-top:4px;line-height:1.4;">Operational notifications</div>',
    '</td>',
    '</tr>',
    '<tr>',
    `<td style="height:4px;line-height:4px;font-size:0;background-color:${style.accentColor};">&nbsp;</td>`,
    '</tr>',
    '<tr>',
    '<td style="padding:24px 28px 8px 28px;">',
    `<div style="font-size:12px;font-weight:700;letter-spacing:0.06em;text-transform:uppercase;color:${style.textColor};margin-bottom:10px;">${escapeHtml(style.badgeLabel)}</div>`,
    `<h1 style="margin:0 0 16px 0;font-size:20px;font-weight:700;line-height:1.35;color:#0F172A;">${escapedTitle}</h1>`,
    bodyHtml,
    '</td>',
    '</tr>',
    linkBlock,
    '<tr>',
    '<td style="padding:20px 28px 24px 28px;">',
    '<div style="border-top:1px solid #E2E8F0;padding-top:16px;font-size:12px;line-height:1.6;color:#64748B;">',
    `${automatedNotice}<br>`,
    'Manage your notification preferences in your INTERA profile.',
    '</div>',
    '</td>',
    '</tr>',
    '</table>',
    '</td>',
    '</tr>',
    '</table>',
    '</body>',
    '</html>',
  ]
    .filter((line) => line.length > 0)
    .join('\n');
}

/**
 * Applies RFC 5321 §4.5.2 transparency (dot-stuffing) and CRLF normalization
 * to a raw message payload prior to SMTP DATA transmission.
 */
export function dotStuffSmtpData(rawMessage: string): string {
  const crlf = rawMessage.replace(/\r\n|\r|\n/g, '\r\n');
  const withTrailingCrlf = crlf.endsWith('\r\n') ? crlf : `${crlf}\r\n`;
  return withTrailingCrlf.replace(/(^|\r\n)\./g, '$1..');
}

/** Builds a complete RFC 5322 / MIME `multipart/alternative` email payload. */
export function buildMimeEmail(params: IEmailEnvelopeParams): IBuiltEmailMessage {
  const now = params.now ?? new Date();
  const domain = extractDomain(params.fromEmail);
  const messageId = `<${crypto.randomUUID()}@${domain}>`;
  const boundary = `----=_INTERA_${crypto.randomBytes(12).toString('hex')}`;

  const subject = buildEmailSubject(
    params.subjectPrefix,
    params.message.severity,
    params.message.title,
  );
  const bodyOptions: IEmailBodyOptions = {
    hasReplyTo: Boolean(params.replyTo),
  };
  const plainText = buildPlainTextBody(params.message, bodyOptions);
  const html = buildHtmlBody(params.message, bodyOptions);

  const headers: string[] = [
    `From: ${formatMailboxHeader(params.fromName, params.fromEmail)}`,
    `To: <${params.toEmail}>`,
  ];
  if (params.replyTo) {
    headers.push(`Reply-To: <${params.replyTo}>`);
  }
  headers.push(
    `Subject: ${encodeHeaderText(subject)}`,
    `Date: ${formatRfc5322Date(now)}`,
    `Message-ID: ${messageId}`,
    'MIME-Version: 1.0',
    'Auto-Submitted: auto-generated',
    `X-INTERA-Severity: ${params.message.severity}`,
    `Content-Type: multipart/alternative; boundary="${boundary}"`,
  );

  const plainBase64 = encodeBase64Mime(plainText.replace(/\n/g, '\r\n'));
  const htmlBase64 = encodeBase64Mime(html.replace(/\n/g, '\r\n'));

  const parts = [
    headers.join('\r\n'),
    '',
    `--${boundary}`,
    'Content-Type: text/plain; charset="utf-8"',
    'Content-Transfer-Encoding: base64',
    '',
    plainBase64,
    `--${boundary}`,
    'Content-Type: text/html; charset="utf-8"',
    'Content-Transfer-Encoding: base64',
    '',
    htmlBase64,
    `--${boundary}--`,
    '',
  ];

  return {
    messageId,
    subject,
    plainText,
    html,
    rawMessage: parts.join('\r\n'),
  };
}

function encodeRfc2047Base64(text: string): string {
  const encodedWords: string[] = [];
  let chunk = '';
  let chunkBytes = 0;

  for (const ch of text) {
    const chBytes = Buffer.byteLength(ch, 'utf8');
    if (chunkBytes + chBytes > MAX_ENCODED_WORD_RAW_BYTES && chunk.length > 0) {
      encodedWords.push(
        `=?UTF-8?B?${Buffer.from(chunk, 'utf8').toString('base64')}?=`,
      );
      chunk = '';
      chunkBytes = 0;
    }
    chunk += ch;
    chunkBytes += chBytes;
  }
  if (chunk.length > 0) {
    encodedWords.push(
      `=?UTF-8?B?${Buffer.from(chunk, 'utf8').toString('base64')}?=`,
    );
  }
  return encodedWords.join('\r\n ');
}

function encodeBase64Mime(text: string): string {
  const base64 = Buffer.from(text, 'utf8').toString('base64');
  if (base64.length === 0) {
    return '';
  }
  const lines: string[] = [];
  for (let i = 0; i < base64.length; i += MIME_BASE64_LINE_LENGTH) {
    lines.push(base64.slice(i, i + MIME_BASE64_LINE_LENGTH));
  }
  return lines.join('\r\n');
}

function normalizeBodyNewlines(text: string): string {
  return text.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
}

function renderEscapedParagraphs(text: string): string {
  const normalized = normalizeBodyNewlines(text).trim();
  if (normalized.length === 0) {
    return '';
  }
  const paragraphs = normalized.split(/\n{2,}/);
  return paragraphs
    .map((paragraph, index) => {
      const marginBottom = index === paragraphs.length - 1 ? '0' : '12px';
      const htmlLines = escapeHtml(paragraph).replace(/\n/g, '<br>');
      return `<p style="margin:0 0 ${marginBottom} 0;font-size:15px;line-height:1.55;color:#334155;word-break:break-word;">${htmlLines}</p>`;
    })
    .join('\n');
}

function formatAutomatedFooterLine(hasReplyTo: boolean): string {
  return hasReplyTo
    ? 'This is an automated notification from your INTERA instance.'
    : 'This is an automated notification from your INTERA instance. Please do not reply to this email.';
}

function extractDomain(email: string): string {
  const atIndex = email.lastIndexOf('@');
  const domain = atIndex >= 0 ? email.slice(atIndex + 1).toLowerCase() : '';
  return domain.length > 0 ? domain : DEFAULT_MESSAGE_ID_DOMAIN;
}
