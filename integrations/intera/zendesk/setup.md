**1. Create a Zendesk OAuth client**

1. Open Zendesk **Admin Center → Apps and integrations → APIs → OAuth clients** and click **Add OAuth client**.
2. Set **Client kind** to **Confidential**, note the **Unique identifier** (`client_id`), save the client, and copy the **Secret** (`client_secret` — shown once).

**2. Configure container settings and authorize**

1. In **Container settings**, fill `subdomain` (for example `acme` for `https://acme.zendesk.com`), `client_id`, `client_secret`, and optionally `ticket_custom_fields` (`*` or comma-separated IDs/titles).
2. Ensure INTERA Core has a public base URL configured so it can relay the `oauth-callback` webhook.
3. Create the connection in INTERA (no extra connection fields are required) and click **Check connection**.
4. Copy the reported `oauth-callback` Redirect URI into the Zendesk OAuth client's **Redirect URLs**, open the single-use sign-in link within 15 minutes (requests read-only `read` scope), then click **Check connection** again.
