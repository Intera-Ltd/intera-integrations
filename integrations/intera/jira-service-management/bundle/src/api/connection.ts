import { OAUTH_CALLBACK_HANDLER_KEY, REGISTRATION_TIMEOUT_MS, STATUS_TIMEOUT_MS } from '../constants';
import type { IJsmOAuthStatus, ITestConnectionContext, ITestConnectionResult } from '../types';
import type { JsmClient } from './jsm-client';

export function isSignedIn(status: IJsmOAuthStatus): boolean {
  return status.auth_mode === 'basic' || status.has_access_token || status.has_refresh_token;
}

export async function resolvePendingAuthorization(
  client: JsmClient,
  status: IJsmOAuthStatus,
  context?: ITestConnectionContext,
): Promise<ITestConnectionResult> {
  if (!status.configured) {
    throw new Error(
      'Intera.JiraServiceManagement.Api has no credentials configured: set either Basic authentication ' +
        '(site_url, email, api_token) or Atlassian OAuth 2.0 (client_id, client_secret) in Container Settings and redeploy.',
    );
  }

  let redirectUri = status.redirect_uri?.trim() ?? '';
  if (!redirectUri) {
    const webhookUrl = context?.webhookUrls?.find((w) => w.handlerKey === OAUTH_CALLBACK_HANDLER_KEY)?.url?.trim() ?? '';
    if (webhookUrl) {
      await client.put('/oauth/redirect-uri', { redirect_uri: webhookUrl }, REGISTRATION_TIMEOUT_MS, context?.signal);
      redirectUri = webhookUrl;
    }
  }

  if (!redirectUri) {
    throw new Error(
      'Not connected to Jira Service Management yet, and INTERA has no public callback address registered for "oauth-callback". ' +
        'Configure a public base URL in INTERA Core (or set JSM__REDIRECTURI in Container Settings) and test the connection again.',
    );
  }

  const data = await client.get('/oauth/authorize-url', STATUS_TIMEOUT_MS, context?.signal);
  const url =
    typeof data === 'object' && data !== null && typeof (data as { url?: unknown }).url === 'string'
      ? (data as { url: string }).url
      : undefined;
  if (!url) {
    throw new Error('Jira Service Management API returned no sign-in link for /oauth/authorize-url');
  }

  return {
    status: 'needs_authorization',
    authorizeUrl: url,
    detail:
      `Authorization required. Ensure your Atlassian 3LO app sets ${redirectUri} as its Callback URL, ` +
      'open the sign-in link within 15 minutes to connect your Jira Service Management site, then test the connection and save once more to pick up custom fields.',
  };
}
