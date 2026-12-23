import { parsePowersoft365Config } from './config';
import { Powersoft365Reader } from './powersoft365/reader';
import type { IIntegrationTestConnectionContext, IIntegrationTestConnectionResult } from './types';

function readText(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim().length > 0 ? value.trim() : undefined;
}

/**
 * Connection probe for the "Test connection" button.
 *
 * Runs the documented Powersoft365 sequence:
 * 1. `GET /test_connection` (reachability without token)
 * 2. `GET /test_login` (token authentication and authorization)
 * 3. `GET /settings` (company profile, default currency, store/station)
 *
 * Does NOT require `request_password_365`; that secret is only needed for `ps_sales`.
 */
export async function testConnection(
  context: IIntegrationTestConnectionContext,
): Promise<IIntegrationTestConnectionResult> {
  const config = parsePowersoft365Config(context.config ?? {});
  const reader = new Powersoft365Reader(config);
  await reader.testConnection();
  await reader.testLogin();
  const settings = await reader.settings();

  const companyInfo =
    typeof settings.company_info === 'object' && settings.company_info !== null
      ? (settings.company_info as Record<string, unknown>)
      : undefined;
  const currencyObj =
    typeof settings.default_currency === 'object' && settings.default_currency !== null
      ? (settings.default_currency as Record<string, unknown>)
      : undefined;

  const companyName =
    readText(companyInfo?.company_name_in_reports) ??
    readText(companyInfo?.company_name) ??
    config.companyId ??
    'Powersoft365';
  const currency = readText(currencyObj?.currency_code_365);
  const storeCode = readText(settings.store_code_365);
  const stationCode = readText(settings.station_code_365);

  const parts = [`Powersoft365: ${companyName}`];
  if (currency !== undefined) parts.push(`currency ${currency}`);
  if (storeCode !== undefined) parts.push(`store ${storeCode}`);
  if (stationCode !== undefined) parts.push(`station ${stationCode}`);

  return { detail: parts.join(' — ') };
}
