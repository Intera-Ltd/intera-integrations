export * from '@intera-integrations/shared/contract-types';

export type IPluginDataSourceId = `jsm_${string}`;

export interface IPluginConfig {
  apiBaseUrl: string;
  serviceToken: string;
  siteUrl?: string;
  serviceDeskIds?: string;
  jqlScope?: string;
}

export interface IJsmOAuthStatus {
  configured: boolean;
  has_access_token: boolean;
  has_refresh_token: boolean;
  access_token_expires_at?: string | null;
  updated_at?: string | null;
  redirect_uri?: string;
  redirect_uri_source?: string | null;
  auth_mode?: 'basic' | 'oauth' | 'none' | null;
}
