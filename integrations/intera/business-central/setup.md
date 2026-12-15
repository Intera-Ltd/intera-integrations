**1. Microsoft Entra ID app registration**

1. Open the [Microsoft Entra admin center](https://entra.microsoft.com/), go to **Identity → Applications → App registrations → New registration** (single-tenant in your directory), and note the **Directory (tenant) ID** and **Application (client) ID**.
2. Go to **Certificates & secrets → Client secrets → New client secret** and copy the secret **Value** (shown once; do not copy the Secret ID).
3. Go to **API permissions → Add a permission → APIs my organization uses → Dynamics 365 Business Central → Application permissions**, add `API.ReadWrite.All` (required for Business Central API v2.0; INTERA only performs `GET` reads), and click **Grant admin consent**.

**2. Authorize the app in Business Central**

1. Open Business Central, search for **Microsoft Entra Applications**, and create a record for the app's **Client ID**.
2. Set **State** to **Enabled**, assign read-only permission sets covering companies, customers, vendors, sales/purchase invoices, and G/L entries (for example `D365 READ`), and run **Grant Consent**.

**3. Configure in INTERA**

1. In **Container settings**, fill **Microsoft Entra ID Tenant ID**, **Business Central environment** (defaults to `Production`), **App Registration Client ID**, and **App Registration Client Secret**.
2. Create the connection in INTERA (no extra connection fields are required) and click **Check connection**.
