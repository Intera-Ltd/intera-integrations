# Jira

Connects INTERA to Jira Cloud using either Atlassian OAuth 2.0 (3LO, relayed automatically through INTERA Core's public `oauth-callback` webhook endpoint) or Atlassian API-token authentication (`site_url` + `email` + `api_token`), with JQL pushdown and custom-field discovery through a companion .NET 11 service.

| | |
| --- | --- |
| Catalog id | `intera.jira` |
| Runtime id | `intera-jira-integration` |
| Version | 3.5.0 |
| INTERA Core | `>=0.5.320` |
| Integration Contract | 2 |
| License | Apache-2.0 |
| Deployment | Docker (`port: 8080`, `health_path: /health`, `data_path: /app/App_Data`) |

## Container settings (`deployment.settings`)

INTERA Core automatically provisions `INTERA_SERVICE_TOKEN` and `INTERA_SERVICE_DATA_KEY` (plus a persistent volume mounted at `/app/App_Data`). Select `auth_type` to display and require only the credentials for the chosen authentication mode.

| Name | Env | Kind | Required | Description |
| --- | --- | --- | --- | --- |
| `auth_type` | `JIRA__AUTHTYPE` | `enum` | yes | `oauth2` (`Atlassian OAuth 2.0 (3LO)`, default) or `api_token` (`API Token (Basic Auth)`) |
| `client_id` | `JIRA__CLIENTID` | `string` | when `oauth2` | Atlassian 3LO app Client ID |
| `client_secret` | `JIRA__CLIENTSECRET` | `secret` | when `oauth2` | Atlassian 3LO app Client Secret |
| `site_url` | `JIRA__SITEURL` | `string` | when `api_token` | Jira Cloud site URL (e.g. `https://acme.atlassian.net`) |
| `email` | `JIRA__EMAIL` | `string` | when `api_token` | Atlassian account email for API token authentication |
| `api_token` | `JIRA__APITOKEN` | `secret` | when `api_token` | Atlassian API token |
| `jql_scope` | `JIRA__JQLSCOPE` | `string` | no | Deployment-level JQL restriction ANDed onto every issue query |
| `issue_custom_fields` | `JIRA__ISSUECUSTOMFIELDS` | `string` | no | Custom fields included on `jira_issues` (`*` or comma-separated IDs/names) |

## Connection configuration (`configSchema`)

When deployed via Marketplace, Core injects `intera_service_url` and `intera_service_token` automatically.

| Field | Kind | Required | Description |
| --- | --- | --- | --- |
| `siteUrl` | `string` | no | Per-connection Jira site URL / Cloud ID (`X-Jira-Site`) |
| `jqlScope` | `string` | no | Per-connection narrowing JQL (`X-Jira-Jql-Scope`) |

## Build and test locally

```bash
cd integrations/intera/jira/bundle
npm ci
npm test
cd -
dotnet build -c Release integrations/intera/jira/service/Intera.Jira.Api.csproj
node scripts/validate-manifest.mjs integrations/intera/jira
```

## License

Apache-2.0, see [LICENSE](../../../LICENSE).
