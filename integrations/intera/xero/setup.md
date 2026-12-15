**1. Create a Xero OAuth 2.0 Web app**

1. Open the [Xero Developer Portal](https://developer.xero.com/app/manage/) and create a **Web app**.
2. Copy the app's **Client ID** (`client_id`) and generate a **Client Secret** (`client_secret`).

**2. Configure container settings and authorize**

1. In **Container settings**, fill `client_id` and `client_secret`.
2. Ensure INTERA Core has a public base URL configured so it can relay the `oauth-callback` webhook.
3. Save the connection in INTERA (leave `tenantId` below empty unless your grant covers multiple Xero organisations) and click **Check connection**.
4. Copy the reported `oauth-callback` Redirect URI into your Xero app's **Redirect URIs**, open the single-use sign-in link within 15 minutes to approve the read-only accounting scopes, then click **Check connection** again.

The service refreshes tokens automatically in the background to prevent Xero's 60-day idle refresh-token expiry.
