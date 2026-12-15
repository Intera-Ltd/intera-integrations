Choose **Authentication type** in **Container settings** (**API Token (Basic Auth)** or **Atlassian OAuth 2.0 (3LO)**).

**Option A: API Token (Basic Auth) (default)**

1. Create an API token in [Atlassian Account Security](https://id.atlassian.com/manage-profile/security/api-tokens) for a Jira Service Management agent or administrator account.
2. In **Container settings**, fill **Jira Cloud Site URL** (e.g. `https://acme.atlassian.net`), **Atlassian Account Email**, and **Atlassian API Token**, then save the connection in INTERA and click **Check connection**.

**Option B: Atlassian OAuth 2.0 (3LO)**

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

3. Copy **Client ID** into **Atlassian OAuth 2.0 (3LO) Client ID** and **Secret** into **Atlassian OAuth 2.0 (3LO) Client Secret** in **Container settings**.
4. Ensure INTERA Core has a public base URL configured for `oauth-callback`, save the connection in INTERA, and click **Check connection**.
5. Copy the reported `oauth-callback` Redirect URI into your Atlassian app under **Authorization → OAuth 2.0 (3LO)**, open the single-use sign-in link within 15 minutes, then click **Check connection** again.

**Optional scoping and custom fields**

- Use **Jira site URL**, **Service Desk IDs or project keys**, and **JQL scope** below for per-connection narrowing, and configure deployment-wide field mappings (**Responsible Support Group Custom Field**, **Ticket External Reference Custom Field**, **Organization External Reference Detail Field**, **Ticket Custom Fields**) in **Container settings**.
