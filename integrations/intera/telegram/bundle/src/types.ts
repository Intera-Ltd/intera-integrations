/**
 * Minimal local copy of the INTERA plugin contracts this bundle uses. The
 * bundle does not depend on `@intera/integrations`, so it builds on its own.
 * The Core loader validates the shape against the real SDK at startup.
 *
 * Sources of truth in INTERA: `integrations/src/sdk/manifest.types.ts` and
 * `integrations/src/sdk/messaging.types.ts`.
 */

export type TMessagingTransportSettingFieldKind =
  | 'string'
  | 'number'
  | 'boolean'
  | 'enum'
  | 'secret'
  | 'user_link';

/**
 * Reason code of a failed connection test or link start: Core translates it
 * into the user's language, the error message stays the fallback
 * (`MESSAGING_TRANSPORT_FAILURE_REASONS` in the SDK).
 */
export type TMessagingTransportFailureReason =
  | 'credentials_invalid'
  | 'credentials_rejected'
  | 'not_found'
  | 'address_invalid'
  | 'unreachable'
  | 'timeout'
  | 'rate_limited'
  | 'webhook_set'
  | 'in_use';

/**
 * Text Core shows in the UI: a plain string, or per language — `ru` for
 * Russian-speaking users, `en` for everyone else.
 */
export type TManifestText = string | { en: string; ru?: string };

export interface IMessagingTransportSettingField {
  name: string;
  label?: TManifestText;
  kind: TMessagingTransportSettingFieldKind;
  required?: boolean;
  options?: string[];
  defaultValue?: string | number | boolean;
}

export interface IMessagingTransportProviderManifest {
  key: string;
  name: string;
  description: TManifestText;
  global_settings?: IMessagingTransportSettingField[];
  user_settings?: IMessagingTransportSettingField[];
}

export interface IIntegrationManifest {
  id: string;
  name: string;
  version: string;
  kind: 'direct_api' | 'readonly_api' | 'legacy';
  capabilities: string[];
  defaultCacheTtlSec: number;
  compatibility?: { integration_contract?: number };
  author?: string;
  description?: string;
  /** Icon inside dist/, e.g. `assets/icon.svg`. */
  iconFile?: string;
  messaging_transport_providers?: IMessagingTransportProviderManifest[];
  /** Setup instructions (markdown without HTML) shown next to the settings. */
  setup_guide?: TManifestText;
}

export type TMessagingTransportSettings = Record<string, unknown>;

export type TMessagingMessageSeverity = 'info' | 'warning' | 'critical';

export interface IMessagingTransportMessage {
  title: string;
  text: string;
  link: string | null;
  severity: TMessagingMessageSeverity;
}

export interface IMessagingTestTransportContext {
  globalSettings: TMessagingTransportSettings;
  /** Name of the INTERA installation (company); `null` when unknown; absent on older Core. */
  installationName?: string | null;
}

export interface IMessagingTestTransportResult {
  detail?: string;
}

export interface IMessagingSendMessageContext {
  globalSettings: TMessagingTransportSettings;
  userSettings: TMessagingTransportSettings;
  message: IMessagingTransportMessage;
}

/** `temporary` — Core retries; `recipient` — only this recipient fails; `permanent` — the transport itself is broken. */
export type TMessagingSendFailureKind = 'temporary' | 'recipient' | 'permanent';

export interface IMessagingSendMessageResult {
  ok: boolean;
  externalReference?: string;
  error?: string;
  failure?: TMessagingSendFailureKind;
}

export interface IMessagingBeginUserLinkContext {
  globalSettings: TMessagingTransportSettings;
  linkToken: string;
}

export interface IMessagingBeginUserLinkResult {
  url: string;
  expiresAt: string;
}

export interface IMessagingPollInboundContext {
  globalSettings: TMessagingTransportSettings;
  cursor: string | null;
}

export interface IMessagingInboundLink {
  linkToken: string;
  userSettings: TMessagingTransportSettings;
}

export interface IMessagingPollInboundResult {
  linked: IMessagingInboundLink[];
  cursor: string | null;
}

export interface IMessagingTransportProviderHooks {
  testTransport(
    context: IMessagingTestTransportContext,
  ): Promise<IMessagingTestTransportResult>;
  sendMessage(
    context: IMessagingSendMessageContext,
  ): Promise<IMessagingSendMessageResult>;
  beginUserLink(
    context: IMessagingBeginUserLinkContext,
  ): Promise<IMessagingBeginUserLinkResult>;
  pollInbound(
    context: IMessagingPollInboundContext,
  ): Promise<IMessagingPollInboundResult>;
}
