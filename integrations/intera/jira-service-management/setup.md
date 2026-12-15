Choose `auth_type` in **Container settings** (`api_token` for Basic Auth, or `oauth2` for Atlassian OAuth 2.0 3LO).

**Option A: API Token (`api_token`, default)**

1. Create an API token in [Atlassian Account Security](https://id.atlassian.com/manage-profile/security/api-tokens) for a Jira Service Management agent or administrator account.
2. In **Container settings**, fill `site_url` (e.g. `https://acme.atlassian.net`), `email`, and `api_token`, then save the connection in INTERA and click **Check connection**.

**Option B: Atlassian OAuth 2.0 (3LO) (`oauth2`)**

1. Open [Atlassian Developer Console](https://developer.atlassian.com/console/myapps/) and create an **OAuth 2.0 integration**.
2. Under **Permissions**, enable Jira Service Management API and Jira API with these scopes:

   ```text
   offline_access
   read:servicedesk-request
   manage:servicedesk-customer
   read:jira-work
   read:jira-user
   read:group:jira
   read:field:jira
   ```

3. Copy **Client ID** (`client_id`) and **Secret** (`client_secret`) into **Container settings**.
4. Ensure INTERA Core has a public base URL configured for `oauth-callback`, save the connection in INTERA, and click **Check connection**.
5. Copy the reported `oauth-callback` Redirect URI into your Atlassian app under **Authorization → OAuth 2.0 (3LO)**, open the single-use sign-in link within 15 minutes, then click **Check connection** again.

**Optional scoping and custom fields**

- Use `siteUrl`, `serviceDeskIds`, and `jqlScope` below for per-connection narrowing, and configure deployment-wide field mappings (`group_field`, `external_reference_field`, `customer_external_reference_field`, `ticket_custom_fields`) in **Container settings**.
