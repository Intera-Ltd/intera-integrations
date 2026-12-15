Choose **Authentication type** in **Container settings** (**Atlassian OAuth 2.0 (3LO)** or **API Token (Basic Auth)**).

**Option A: Atlassian OAuth 2.0 (3LO) (default)**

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

3. From **Settings**, copy **Client ID** into **Atlassian OAuth 2.0 (3LO) Client ID** and **Secret** into **Atlassian OAuth 2.0 (3LO) Client Secret** in **Container settings**.
4. Ensure INTERA Core has a public base URL configured for `oauth-callback`, save the connection in INTERA, and click **Check connection**.
5. Copy the reported `oauth-callback` Redirect URI into your Atlassian app under **Authorization → OAuth 2.0 (3LO)**, open the single-use sign-in link within 15 minutes, then click **Check connection** again.

**Option B: API Token (Basic Auth)**

1. Create an API token in [Atlassian Account Security](https://id.atlassian.com/manage-profile/security/api-tokens).
2. In **Container settings**, select **API Token (Basic Auth)** in **Authentication type** and fill **Jira Cloud Site URL** (e.g. `https://acme.atlassian.net`), **Atlassian Account Email**, and **Atlassian API Token**, then save the connection and click **Check connection**.

**Optional overrides**

- Leave **Jira site URL** below empty unless your OAuth grant covers multiple Jira sites; use **JQL scope** (e.g. `project in (DEV, OPS)`) to narrow queries per connection.
