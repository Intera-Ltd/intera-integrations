# Revolut Business

Connects INTERA to Revolut Business via OAuth 2.0 with RSA JWT client assertions (relayed automatically through INTERA Core's public `oauth-callback` webhook endpoint, with AES-256-GCM encrypted token persistence under `/app/App_Data`), exposing accounts, balances, exchange rates, and leg-grain transactions through a companion .NET 11 service.

| | |
| --- | --- |
| Catalog id | `intera.revolut` |
| Runtime id | `intera-revolut-integration` |
| Version | 3.5.2 |
| INTERA Core | `>=0.5.316` |
| Integration Contract | 2 |
| License | Apache-2.0 |
| Deployment | Docker (`port: 8080`, `health_path: /health`, `data_path: /app/App_Data`) |

## Container settings (`deployment.settings`)

| Name | Env | Kind | Required | Description |
| --- | --- | --- | --- | --- |
| `environment` | `REVOLUT__ENVIRONMENT` | `enum` | yes | `production` (default) or `sandbox` |
| `client_id` | `REVOLUT__CLIENTID` | `string` | yes | Revolut OAuth Client ID |
| `private_key_pem` | `REVOLUT__PRIVATEKEYPEM` | `secret` | yes | PEM-encoded RSA private key whose public certificate is uploaded in Revolut Business API settings |
| `client_assertion_issuer` | `REVOLUT__CLIENTASSERTIONISSUER` | `string` | yes | Domain of your Redirect URI (without scheme), as required by Revolut JWT client assertions |

## Connection configuration (`configSchema`)

Zero manual fields (`configSchema: []`). INTERA Core automatically injects `intera_service_url` and `intera_service_token`, registers the `oauth-callback` webhook URL, and surfaces the single-use sign-in link during **Test connection** when authorization is required.

## Build and test locally

```bash
cd integrations/intera/revolut/bundle
npm ci
npm test
cd -
dotnet build -c Release integrations/intera/revolut/service/Intera.Revolut.Api.csproj
node scripts/validate-manifest.mjs integrations/intera/revolut
```

## License

Apache-2.0, see [LICENSE](../../../LICENSE).
