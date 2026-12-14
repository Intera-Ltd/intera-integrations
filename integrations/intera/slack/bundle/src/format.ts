import {
  OPEN_IN_INTERA_LABEL,
  SEVERITY_STYLES,
  SLACK_FALLBACK_MAX_LENGTH,
  SLACK_SECTION_MAX_LENGTH,
  SLACK_TITLE_MAX_LENGTH,
  TRUNCATION_MARK,
} from './constants';
import type { IMessagingTransportMessage } from './types';

export interface ISlackPostMessagePayload {
  channel: string;
  text: string;
  unfurl_links: false;
  unfurl_media: false;
  attachments: Array<{
    color: string;
    fallback: string;
    blocks?: Array<Record<string, unknown>>;
  }>;
}

/**
 * Builds a Slack `chat.postMessage` payload:
 * - Top-level `text` holds only the escaped severity + title line (Slack
 *   renders top-level `text` above `attachments`, so body and link stay inside
 *   the colored attachment card without duplicating the message).
 * - Inside `attachments[0].blocks`: body `section` (escaped mrkdwn) and
 *   optional non-interactive `Open in INTERA` `context` link.
 */
export function buildSlackMessagePayload(
  channel: string,
  message: IMessagingTransportMessage,
): ISlackPostMessagePayload {
  const style = SEVERITY_STYLES[message.severity] ?? SEVERITY_STYLES.info;
  const rawTitle = message.title.trim() || 'INTERA notification';
  const rawText = message.text.trim();
  const safeLink = safeHttpUrl(message.link);

  const titlePrefix = `[${style.label}] `;
  const escapedTitle = escapeAndTruncateMrkdwn(
    rawTitle,
    Math.max(1, SLACK_TITLE_MAX_LENGTH - titlePrefix.length),
  );
  const topText = `${titlePrefix}${escapedTitle}`;

  const blocks: Array<Record<string, unknown>> = [];
  if (rawText !== '') {
    blocks.push({
      type: 'section',
      text: {
        type: 'mrkdwn',
        text: escapeAndTruncateMrkdwn(rawText, SLACK_SECTION_MAX_LENGTH),
      },
    });
  }
  if (safeLink !== null) {
    blocks.push({
      type: 'context',
      elements: [
        {
          type: 'mrkdwn',
          text: `<${safeLink}|${OPEN_IN_INTERA_LABEL}>`,
        },
      ],
    });
  }

  const fallbackParts = [topText];
  if (rawText !== '') {
    fallbackParts.push(escapeSlackMrkdwn(rawText));
  }
  if (safeLink !== null) {
    fallbackParts.push(safeLink);
  }
  const fallback = truncateEscapedMrkdwn(
    fallbackParts.join('\n'),
    SLACK_FALLBACK_MAX_LENGTH,
  );

  return {
    channel,
    text: topText,
    unfurl_links: false,
    unfurl_media: false,
    attachments: [
      {
        color: style.color,
        fallback,
        ...(blocks.length > 0 && { blocks }),
      },
    ],
  };
}

/**
 * Escapes Slack mrkdwn control characters (`&`, `<`, `>`) so user/alert text
 * cannot inject mentions (`<@U...>`, `<!channel>`) or unintended links.
 */
export function escapeSlackMrkdwn(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

/**
 * Escapes mrkdwn and fits the result within `maxLength` UTF-16 code units
 * without splitting surrogate pairs or HTML entities (`&amp;`, `&lt;`, `&gt;`).
 */
export function escapeAndTruncateMrkdwn(
  text: string,
  maxLength: number,
): string {
  const escaped = escapeSlackMrkdwn(text);
  if (escaped.length <= maxLength) {
    return escaped;
  }
  const limit = Math.max(0, maxLength - TRUNCATION_MARK.length);
  let result = '';
  for (const char of text) {
    const piece = escapeMrkdwnChar(char);
    if (result.length + piece.length > limit) {
      break;
    }
    result += piece;
  }
  return `${result}${TRUNCATION_MARK}`;
}

/** Truncates to at most `maxLength` UTF-16 code units without splitting a surrogate pair. */
export function truncateByCodePoints(text: string, maxLength: number): string {
  if (text.length <= maxLength) {
    return text;
  }
  const limit = Math.max(0, maxLength - TRUNCATION_MARK.length);
  let result = '';
  for (const char of text) {
    if (result.length + char.length > limit) {
      break;
    }
    result += char;
  }
  return `${result}${TRUNCATION_MARK}`;
}

function escapeMrkdwnChar(char: string): string {
  if (char === '&') return '&amp;';
  if (char === '<') return '&lt;';
  if (char === '>') return '&gt;';
  return char;
}

/**
 * Truncates already-escaped mrkdwn without splitting `&amp;`, `&lt;`, `&gt;`
 * or surrogate pairs.
 */
function truncateEscapedMrkdwn(escaped: string, maxLength: number): string {
  if (escaped.length <= maxLength) {
    return escaped;
  }
  const limit = Math.max(0, maxLength - TRUNCATION_MARK.length);
  let cut = truncateByCodePoints(escaped, limit + TRUNCATION_MARK.length).slice(
    0,
    -TRUNCATION_MARK.length,
  );
  // Drop any trailing incomplete entity fragment (`&`, `&a`, `&am`, `&amp`, `&l`, `&lt`, `&g`, `&gt`).
  cut = cut.replace(/&(?:a(?:mp?)?|l(?:t)?|g(?:t)?)?$/, '');
  return `${cut}${TRUNCATION_MARK}`;
}

/** Allows only `http(s)` navigation links and escapes Slack link delimiters. */
function safeHttpUrl(link: string | null): string | null {
  if (typeof link !== 'string' || link.trim() === '') {
    return null;
  }
  try {
    const parsed = new URL(link.trim());
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return null;
    }
    return parsed.href
      .replace(/&/g, '&amp;')
      .replace(/</g, '%3C')
      .replace(/>/g, '%3E')
      .replace(/\|/g, '%7C');
  } catch {
    return null;
  }
}
