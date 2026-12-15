**1. Generate an RSA key pair and certificate**

1. Create a 2048-bit RSA private key and self-signed X.509 certificate:

   ```bash
   openssl genrsa -out privatecert.pem 2048
   openssl req -new -x509 -key privatecert.pem -out publiccert.cer -days 1825
   ```

**2. Create a Revolut Business API certificate**

1. Open [Revolut Business](https://business.revolut.com/) (or [Sandbox](https://sandbox-business.revolut.com/)), go to **Settings → APIs → Business API**, and add a new API certificate.
2. Upload `publiccert.cer`, set the **OAuth redirect URI** to your INTERA Core `oauth-callback` URL (reported during **Check connection** below if you do not know it yet), and copy the generated **Client ID**.

**3. Configure container settings and authorize**

1. In **Container settings**, select **Revolut Business Environment** (**Production** or **Sandbox**) and fill **Revolut OAuth Client ID**, the full PEM contents of `privatecert.pem` in **RSA Private Key (PEM)**, and **JWT Client Assertion Issuer (iss)** (the domain of your Redirect URI without `https://`, e.g. `intera.example.com`).
2. Ensure INTERA Core has a public base URL configured for `oauth-callback`, save the connection in INTERA, and click **Check connection**.
3. Verify the reported `oauth-callback` Redirect URI matches the Redirect URI registered in Revolut Business, open the single-use sign-in link within 15 minutes to approve access, then click **Check connection** again.
