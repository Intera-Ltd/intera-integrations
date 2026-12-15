**1. Register an app in Eurobank Developer Portal**

1. Open the [Eurobank Developer Portal](https://openbanking.hellenicbank.com/) and create a B2B / Open Banking v2 application with read scopes `v2.b2b.get.accounts`, `v2.b2b.get.account.details`, and `v2.b2b.get.account.transactions`.
2. Copy the application's Client ID and Client Secret. For production, also obtain the bank-issued mTLS client certificate (PEM certificate + private key, or base64-encoded `.pfx` bundle; **None (Sandbox only)** works in sandbox only).

**2. Configure container settings and authorize**

1. In **Container settings**, fill **Eurobank OAuth Client ID**, **Eurobank OAuth Client Secret**, **mTLS Client Certificate format** (**PEM Certificate + Private Key**, **PKCS#12 (.pfx Base64)**, or **None (Sandbox only)**), and the matching certificate fields (**mTLS Client Certificate (PEM)** + **mTLS Client Private Key (PEM)**, or **mTLS Client Certificate (.pfx Base64)**, plus **mTLS Certificate / Private Key Password** if encrypted).
2. Ensure INTERA Core has a public base URL configured so it can relay the `oauth-callback` webhook.
3. Save the connection in INTERA and click **Check connection**. Copy the `oauth-callback` Redirect URI shown in the status message and add it to your Eurobank application's allowed redirect URLs.
4. Open the single-use sign-in link within 15 minutes to authorize access, then click **Check connection** again.
