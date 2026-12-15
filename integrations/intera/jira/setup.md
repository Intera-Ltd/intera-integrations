Choose `auth_type` in **Container settings** (`oauth2` for Atlassian OAuth 2.0 3LO, or `api_token` for Basic Auth).

**Option A: Atlassian OAuth 2.0 (3LO) (`oauth2`, default)**

1. Open [Atlassian Developer Console](https://developer.atlassian.com/console/myapps/) and create an **OAuth 2.0 integration**.
2. Under **Permissions → Jira API**, enable these read-only scopes (classic and granular):

   ```text
   offline_access
   read:jira-work
   read:jira-user
   read:board-scope:jira-software
   read:board-scope.admin:jira-software
   read:sprint:jira-software
   read:project:jira
   read:field:jira
   read:field.option:jira
   read:custom-field-contextual-configuration:jira
   ```

3. Copy **Client ID** (`client_id`) and **Secret** (`client_secret`) from **Settings** into **Container settings**.
4. Ensure INTERA Core has a public base URL configured for `oauth-callback`, save the connection in INTERA, and click **Check connection**.
5. Copy the reported `oauth-callback` Redirect URI into your Atlassian app under **Authorization → OAuth 2.0 (3LO)**, open the single-use sign-in link within 15 minutes, then click **Check connection** again.

**Option B: API Token (`api_token`)**

1. Create an API token in [Atlassian Account Security](https://id.atlassian.com/manage-profile/security/api-tokens).
2. In **Container settings**, select `api_token` and fill `site_url` (e.g. `https://acme.atlassian.net`), `email`, and `api_token`, then save the connection and click **Check connection**.

**Optional overrides**

- Leave `siteUrl` below empty unless your OAuth grant covers multiple Jira sites; use `jqlScope` (e.g. `project in (DEV, OPS)`) to narrow queries per connection.
