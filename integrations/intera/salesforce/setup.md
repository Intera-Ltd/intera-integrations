**1. Create a Salesforce app with Client Credentials flow**

1. In Salesforce **Setup**, create a **Connected App** (or **External Client App**), enable OAuth settings with the **Client Credentials Flow** turned on, and assign an execution user that has read access to Accounts, Opportunities, Cases, Tasks, Events, and Orders.
2. Copy the app's **Consumer Key** (`client_id`) and **Consumer Secret** (`client_secret`).
3. Find your org's **My Domain** URL under **Setup → My Domain** (for example `https://acme.my.salesforce.com` or `https://acme--dev.sandbox.my.salesforce.com`). Do not use generic `login.salesforce.com` or `test.salesforce.com` — Salesforce requires the org's My Domain URL for the client-credentials grant.

**2. Configure in INTERA**

1. In **Container settings**, fill `login_url`, `client_id`, and `client_secret`.
2. Create the connection in INTERA (no extra connection fields are required) and click **Check connection**.
