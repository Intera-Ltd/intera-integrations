export * as bundle from '../src/index';
export { manifest } from '../src/manifest';
export {
  buildEmailSubject,
  buildHtmlBody,
  buildMimeEmail,
  buildPlainTextBody,
  dotStuffSmtpData,
  encodeHeaderText,
  escapeHtml,
  formatMailboxHeader,
  parseSafeNotificationLink,
} from '../src/mime';
export {
  classifyEmailFailure,
  describeEmailError,
  emailFailureReason,
  redactSecrets,
} from '../src/errors';
export {
  parseEhloCapabilities,
  resolveEhloIdentity,
  sendSmtpMessage,
  verifySmtpConnection,
} from '../src/smtp-client';
export { createEmailTransport } from '../src/transport';
export {
  isValidEmailAddress,
  normalizeEmailAddress,
  parseSmtpConfig,
  parseSmtpHost,
  parseSmtpPort,
  resolveRecipientEmail,
} from '../src/validation';
