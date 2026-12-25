/**
 * Minimal local copy of the INTERA plugin contracts this bundle uses. The
 * bundle does not depend on `@intera/integrations`, so it builds on its own.
 * The Core loader validates the shape against the real SDK at startup.
 *
 * Sources of truth in INTERA: `integrations/src/sdk/manifest.types.ts`,
 * `integrations/src/sdk/messaging-transport-contract.ts`, and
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
 * Reason code of a failed connection test: Core translates it into the
 * administrator's language, while the English error message stays the fallback
 * (`MESSAGING_TRANSPORT_FAILURE_REASONS` in the SDK).
 */
export type TMessagingTransportFailureReason =
  | 'credentials_invalid'
  | 'credentials_rejected'
  | 'not_found'
  | 'address_invalid'
  | 'tls_error'
  | 'unreachable'
  | 'timeout'
  | 'rate_limited'
  | 'webhook_set'
  | 'in_use'
  | 'missing_scope';

/**
 * Text Core shows in the UI: a plain string, or per language — `ru` for
 * Russian-speaking users, `en` for everyone else.
 */
export type TManifestText = string | { en: string; ru?: string };

/** Show a setting field only while sibling `field` matches one of `equals`. */
export interface IMessagingTransportSettingCondition {
  field: string;
  equals: (string | number | boolean)[];
}

export interface IMessagingTransportSettingField {
  name: string;
  label?: TManifestText;
  description?: TManifestText;
  kind: TMessagingTransportSettingFieldKind;
  required?: boolean;
  options?: string[];
  optionLabels?: Record<string, TManifestText>;
  defaultValue?: string | number | boolean;
  visibleWhen?: IMessagingTransportSettingCondition;
  /** Rare setting with a sensible default: INTERA folds it under «Advanced». */
  advanced?: boolean;
}

/** Ready-made `global_settings` values for a well-known SMTP service. */
export interface IMessagingTransportSettingsPreset {
  key: string;
  label: TManifestText;
  description?: TManifestText;
  values: Record<string, string | number | boolean>;
}

export interface IMessagingTransportProviderManifest {
  key: string;
  name: string;
  description: TManifestText;
  global_settings?: IMessagingTransportSettingField[];
  user_settings?: IMessagingTransportSettingField[];
  presets?: IMessagingTransportSettingsPreset[];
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
  installationName?: string | null;
}

export interface IMessagingTestTransportResult {
  detail?: string;
}

/** Known INTERA account details of the recipient, when available. */
export interface IMessagingRecipientContext {
  email: string | null;
}

export interface IMessagingSendMessageContext {
  globalSettings: TMessagingTransportSettings;
  userSettings: TMessagingTransportSettings;
  message: IMessagingTransportMessage;
  recipient?: IMessagingRecipientContext;
}

/** `temporary` — Core retries; `recipient` — only this recipient fails; `permanent` — the transport itself is broken. */
export type TMessagingSendFailureKind = 'temporary' | 'recipient' | 'permanent';

export interface IMessagingSendMessageResult {
  ok: boolean;
  externalReference?: string;
  error?: string;
  failure?: TMessagingSendFailureKind;
}

export interface IMessagingTransportProviderHooks {
  testTransport(
    context: IMessagingTestTransportContext,
  ): Promise<IMessagingTestTransportResult>;
  sendMessage(
    context: IMessagingSendMessageContext,
  ): Promise<IMessagingSendMessageResult>;
}
