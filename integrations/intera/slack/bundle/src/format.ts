import {
  OPEN_IN_INTERA_LABEL,
  SEVERITY_STYLES,
  SLACK_FALLBACK_MAX_LENGTH,
  SLACK_HEADER_MAX_LENGTH,
  SLACK_SECTION_MAX_LENGTH,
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
    blocks: Array<Record<string, unknown>>;
  }>;
}

/**
 * Builds a Slack `chat.postMessage` payload with Block Kit inside a colored
 * attachment bar, plain-text fallback, escaped mrkdwn, disabled link unfurling,
 * and no interactive actions.
 */
export function buildSlackMessagePayload(
  channel: string,
  message: IMessagingTransportMessage,
): ISlackPostMessagePayload {
  const style = SEVERITY_STYLES[message.severity] ?? SEVERITY_STYLES.info;
  const rawTitle = message.title.trim() || 'INTERA notification';
  const rawText = message.text.trim();
  const safeLink = safeHttpUrl(message.link);

  const headerText = truncateByCodePoints(
    `${style.label}: ${rawTitle}`,
    SLACK_HEADER_MAX_LENGTH,
  );
  const bodyMrkdwn = truncateByCodePoints(
    escapeSlackMrkdwn(rawText || rawTitle),
    SLACK_SECTION_MAX_LENGTH,
  );

  const blocks: Array<Record<string, unknown>> = [
    {
      type: 'header',
      text: {
        type: 'plain_text',
        text: headerText,
        emoji: false,
      },
    },
    {
      type: 'section',
      text: {
        type: 'mrkdwn',
        text: bodyMrkdwn,
      },
    },
  ];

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

  const fallbackParts = [`[${style.label}] ${rawTitle}`];
  if (rawText !== '') {
    fallbackParts.push(rawText);
  }
  if (safeLink !== null) {
    fallbackParts.push(safeLink);
  }
  const fallback = truncateByCodePoints(
    fallbackParts.join('\n'),
    SLACK_FALLBACK_MAX_LENGTH,
  );

  return {
    channel,
    text: fallback,
    unfurl_links: false,
    unfurl_media: false,
    attachments: [
      {
        color: style.color,
        fallback,
        blocks,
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
