# Jira Service Management

Connects INTERA to Jira Service Management Cloud (`/rest/servicedeskapi/*` and `/rest/api/3/*`) using either Atlassian OAuth 2.0 (3LO, relayed automatically through INTERA Core's public `oauth-callback` webhook) or Basic API-token authentication (`site_url` + `email` + `api_token`). Implements all 12 data sources of the **Customer Support System (`css@1.0.0`)** integration standard alongside 8 Jira Service Management companion sources.

| | |
| --- | --- |
| Catalog id | `intera.jira-service-management` |
| Runtime id | `intera-jira-service-management-integration` |
| Version | 1.1.0 |
| INTERA Core | `>=0.5.320` |
| Integration Contract | 2 |
| Provides | `css@1.0.0` |
| License | Apache-2.0 |
| Deployment | Docker (`port: 8080`, `health_path: /health`, `data_path: /app/App_Data`) |

## Container settings (`deployment.settings`)

INTERA Core automatically provisions `INTERA_SERVICE_TOKEN` and `INTERA_SERVICE_DATA_KEY` (plus a persistent volume mounted at `/app/App_Data`). Select `auth_type` to display and require only the credentials for the chosen authentication mode.

| Name | Env | Kind | Required | Description |
| --- | --- | --- | --- | --- |
| `auth_type` | `JSM__AUTHTYPE` | `enum` | yes | `api_token` (`API Token (Basic Auth)`, default) or `oauth2` (`Atlassian OAuth 2.0 (3LO)`) |
| `site_url` | `JSM__SITEURL` | `string` | when `api_token` | Jira Cloud site URL (e.g. `https://acme.atlassian.net`) |
| `email` | `JSM__EMAIL` | `string` | when `api_token` | Atlassian account email for API token authentication |
| `api_token` | `JSM__APITOKEN` | `secret` | when `api_token` | Atlassian API token |
| `client_id` | `JSM__CLIENTID` | `string` | when `oauth2` | Atlassian 3LO app Client ID |
| `client_secret` | `JSM__CLIENTSECRET` | `secret` | when `oauth2` | Atlassian 3LO app Client Secret |
| `service_desk_ids` | `JSM__SERVICEDESKIDS` | `string` | no | Deployment-level Service Desk IDs or project keys restricting all reads |
| `jql_scope` | `JSM__JQLSCOPE` | `string` | no | Deployment-level JQL restriction ANDed onto every ticket query |
| `group_field` | `JSM__GROUPFIELD` | `string` | no | Jira custom field ID or name mapped to `tickets.group_id` (`css@1.0.0`) |
| `external_reference_field` | `JSM__EXTERNALREFERENCEFIELD` | `string` | no | Jira custom field ID or name mapped to `tickets.external_reference` (`css@1.0.0`) |
| `customer_external_reference_field` | `JSM__CUSTOMEREXTERNALREFERENCEFIELD` | `string` | no | JSM organization detail field name mapped to `organizations.external_reference` (`css@1.0.0`) |
| `ticket_custom_fields` | `JSM__TICKETCUSTOMFIELDS` | `string` | no | Custom fields exposed on `jsm_tickets` (`*` or comma-separated IDs/names) |

## Connection configuration (`configSchema`)

| Field | Kind | Required | Description |
| --- | --- | --- | --- |
| `siteUrl` | `string` | no | Per-connection Jira site URL / Cloud ID (`X-Jsm-Site`) |
| `serviceDeskIds` | `string` | no | Per-connection Service Desk IDs or project keys (`X-Jsm-Service-Desks`) |
| `jqlScope` | `string` | no | Per-connection narrowing JQL (`X-Jsm-Jql-Scope`) |

## Data sources

### `css@1.0.0` Integration Standard sources

- `jsm_tickets` (`css.tickets`) — Customer support requests in selected Service Desks
- `jsm_ticket_metrics` (`css.ticket_metrics`) — Lifecycle metrics derived from SLA cycles, changelog transitions, and comments
- `jsm_ticket_comments` (`css.ticket_comments`) — Public customer replies and internal agent comments (`is_public`)
- `jsm_ticket_events` (`css.ticket_events`) — Flattened field-level changelog events (`POST /rest/api/3/changelog/bulkfetch`)
- `jsm_organizations` (`css.customers`) — Customer organizations in Jira Service Management
- `jsm_users` (`css.users`) — Service desk customers, agents, and administrators with permission-resolved `css_role`
- `jsm_groups` (`css.groups`) — Jira user groups
- `jsm_group_memberships` (`css.group_memberships`) — Group memberships
- `jsm_request_types` (`css.request_types`) — Portal request types and request-type group categories
- `jsm_ticket_slas` (`css.ticket_slas`) — Completed and ongoing SLA measurement cycles using Jira's working-calendar timers
- `jsm_ticket_attachments` (`css.ticket_attachments`) — Request and comment attachment metadata with sanitized download URLs
- `jsm_satisfaction_ratings` (`css.ticket_satisfaction`) — CSAT ratings normalized to `0..100` (`(stars - 1) * 25`)

### Additional JSM sources

- `jsm_service_desks` — Service desks and portal URLs
- `jsm_queues` — Agent queues and issue counts
- `jsm_queue_tickets` — Many-to-many queue ↔ ticket membership
- `jsm_statuses` — Workflow statuses and normalized `css_status`
- `jsm_custom_fields` — Site custom fields and `jsm_tickets` column names
- `jsm_organization_users` — Organization ↔ user membership
- `jsm_ticket_organizations` — Ticket ↔ organization membership
- `jsm_ticket_participants` — Additional request participants

## Build and test locally

```bash
cd integrations/intera/jira-service-management/bundle
npm ci
npm test
cd -
dotnet build -c Release integrations/intera/jira-service-management/service/Intera.JiraServiceManagement.Api.csproj
node scripts/validate-manifest.mjs integrations/intera/jira-service-management
```

## License

Apache-2.0, see [LICENSE](../../../LICENSE).
