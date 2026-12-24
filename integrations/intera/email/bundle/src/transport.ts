import {
  HOOK_BUDGET_MS,
  SMTP_PASSWORD_SETTING,
  SMTP_SECURITY_TLS,
  SMTP_USERNAME_SETTING,
} from './constants';
import {
  classifyEmailFailure,
  describeEmailError,
  emailFailureReason,
} from './errors';
import { buildMimeEmail } from './mime';
import {
  defaultSmtpClientDeps,
  sendSmtpMessage,
  verifySmtpConnection,
  type ISmtpClientDeps,
  type ISmtpVerifyResult,
} from './smtp-client';
import type {
  IMessagingTransportProviderHooks,
  TMessagingTransportSettings,
} from './types';
import {
  parseSmtpConfig,
  resolveRecipientEmail,
  type ISmtpConnectionConfig,
} from './validation';

/** Hooks of the Email (SMTP) provider; dependencies can be replaced in unit tests. */
export function createEmailTransport(
  deps: ISmtpClientDeps = defaultSmtpClientDeps,
): IMessagingTransportProviderHooks {
  return {
    async testTransport({ globalSettings }) {
      const deadlineMs = deps.now() + HOOK_BUDGET_MS;
      const secrets = collectSecrets(globalSettings);
      try {
        const config = parseSmtpConfig(globalSettings);
        const info = await verifySmtpConnection(config, deadlineMs, deps);
        return { detail: formatTestDetail(config, info) };
      } catch (error: unknown) {
        throw readableError(error, secrets);
      }
    },

    async sendMessage({ globalSettings, userSettings, message, recipient }) {
      const deadlineMs = deps.now() + HOOK_BUDGET_MS;
      const secrets = collectSecrets(globalSettings);

      let config: ISmtpConnectionConfig;
      try {
        config = parseSmtpConfig(globalSettings);
      } catch (error: unknown) {
        return {
          ok: false,
          error: describeEmailError(error, secrets),
          failure: classifyEmailFailure(error),
        };
      }

      const resolvedRecipient = resolveRecipientEmail(userSettings, recipient);
      if (!resolvedRecipient.ok) {
        return {
          ok: false,
          error: resolvedRecipient.error,
          failure: 'recipient',
        };
      }

      const built = buildMimeEmail({
        fromEmail: config.fromEmail,
        fromName: config.fromName,
        replyTo: config.replyTo,
        toEmail: resolvedRecipient.email,
        subjectPrefix: config.subjectPrefix,
        message,
        now: new Date(deps.now()),
      });

      try {
        await sendSmtpMessage(
          config,
          resolvedRecipient.email,
          built.rawMessage,
          deadlineMs,
          deps,
        );
        return {
          ok: true,
          externalReference: built.messageId,
        };
      } catch (error: unknown) {
        return {
          ok: false,
          error: describeEmailError(error, secrets),
          failure: classifyEmailFailure(error),
        };
      }
    },
  };
}

function readableError(
  error: unknown,
  secrets: readonly string[],
): Error & { reason?: string } {
  const result: Error & { reason?: string } = new Error(
    describeEmailError(error, secrets),
  );
  const reason = emailFailureReason(error);
  if (reason !== null) {
    result.reason = reason;
  }
  return result;
}

function collectSecrets(settings: TMessagingTransportSettings): string[] {
  const secrets: string[] = [];
  const rawPass = settings[SMTP_PASSWORD_SETTING];
  if (typeof rawPass === 'string' && rawPass.length > 0) {
    secrets.push(rawPass);
    const rawUser = settings[SMTP_USERNAME_SETTING];
    if (typeof rawUser === 'string' && rawUser.trim().length > 0) {
      const authPlain = Buffer.from(
        `\0${rawUser.trim()}\0${rawPass}`,
        'utf8',
      ).toString('base64');
      secrets.push(authPlain);
    }
  }
  return secrets;
}

function formatTestDetail(
  config: ISmtpConnectionConfig,
  info: ISmtpVerifyResult,
): string {
  const securityLabel =
    config.security === SMTP_SECURITY_TLS ? 'Implicit TLS' : 'STARTTLS';
  const details: string[] = [securityLabel];
  if (info.tlsProtocol) {
    details.push(info.tlsProtocol);
  }
  details.push(
    info.authMechanism ? `AUTH ${info.authMechanism}` : 'no auth',
  );
  return `SMTP ${config.host}:${config.port} (${details.join(', ')})`;
}
