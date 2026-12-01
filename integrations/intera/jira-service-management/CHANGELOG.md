# Changelog

All notable changes to this integration are documented here. The format
follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the
version follows [Semantic Versioning](https://semver.org/).

## [1.0.0] - 2026-12-01

### Added

- Initial release of `intera.jira-service-management` (`intera-jira-service-management-integration`) for Jira Service Management Cloud (`/rest/servicedeskapi/*` and `/rest/api/3/*`).
- Dual authentication: Atlassian OAuth 2.0 (3LO) with automatic `oauth-callback` webhook relay and AES-256-GCM encrypted rotating refresh-token storage, plus Basic authentication (`site_url`, `email`, `api_token`).
- Full `css@1.0.0` Customer Support System integration standard implementation (`provides: [css@1.0.0]`) with injective `providesGlobal` mappings across all 12 standard datasources (`jsm_tickets`, `jsm_ticket_metrics`, `jsm_ticket_comments`, `jsm_ticket_events`, `jsm_organizations`, `jsm_users`, `jsm_groups`, `jsm_group_memberships`, `jsm_request_types`, `jsm_ticket_slas`, `jsm_ticket_attachments`, `jsm_satisfaction_ratings`).
- Eight companion JSM datasources (`jsm_service_desks`, `jsm_queues`, `jsm_queue_tickets`, `jsm_statuses`, `jsm_custom_fields`, `jsm_organization_users`, `jsm_ticket_organizations`, `jsm_ticket_participants`) and dynamic ticket custom-field discovery in `provisionInstance`.
