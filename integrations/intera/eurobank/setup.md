**1. Register an app in Eurobank Developer Portal**

1. Open the [Eurobank Developer Portal](https://openbanking.hellenicbank.com/) and create a B2B / Open Banking v2 application with read scopes `v2.b2b.get.accounts`, `v2.b2b.get.account.details`, and `v2.b2b.get.account.transactions`.
2. Copy the application's `client_id` and `client_secret`. For production, also obtain the bank-issued mTLS client certificate (`pem` certificate + private key, or base64-encoded `.pfx` bundle; `mtls_mode: none` works in sandbox only).

**2. Configure container settings and authorize**

1. In **Container settings**, fill `client_id`, `client_secret`, `mtls_mode` (`pem`, `pfx`, or `none`), and the matching certificate fields (`client_certificate_pem` + `client_private_key_pem`, or `client_certificate_pfx_base64`, plus `client_certificate_password` if encrypted).
2. Ensure INTERA Core has a public base URL configured so it can relay the `oauth-callback` webhook.
3. Save the connection in INTERA and click **Check connection**. Copy the `oauth-callback` Redirect URI shown in the status message and add it to your Eurobank application's allowed redirect URLs.
4. Open the single-use sign-in link within 15 minutes to authorize access, then click **Check connection** again.
