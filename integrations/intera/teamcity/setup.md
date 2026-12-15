1. Sign in to your TeamCity server as a user with read access to the projects you want to monitor (`Project viewer` role recommended).
2. Open **Profile → Access Tokens → Create access token** and copy the generated token.
3. In **Container settings**, fill `server_url` (root HTTPS URL including any context path, e.g. `https://teamcity.example.com`) and paste the token into `api_token`.
4. Create the connection in INTERA (no extra connection fields are required) and click **Check connection**.
