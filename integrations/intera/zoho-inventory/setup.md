**1. Create a Zoho Self Client and mint a refresh token**

1. Open the Zoho API Console for your region (`https://api-console.zoho.com` for `.com`, or `.eu`, `.in`, `.com.au`, `.jp`, `.ca`, `.com.cn`, `.sa`) and create a **Self Client**. Note its **Client ID** (`client_id`) and **Client Secret** (`client_secret`).
2. Under **Generate Code**, enter read scopes (`ZohoInventory.FullAccess.READ` or individual `ZohoInventory.*.READ` scopes including `ZohoInventory.settings.READ`), choose a time duration, and generate a one-time grant code.
3. Exchange the grant code for a non-expiring `refresh_token` against your region's accounts host (replace `com` with your `data_center` suffix if needed):

   ```bash
   curl -X POST "https://accounts.zoho.com/oauth/v2/token" \
     -d "grant_type=authorization_code" \
     -d "client_id=<client_id>" \
     -d "client_secret=<client_secret>" \
     -d "code=<grant_code>"
   ```

4. Copy `refresh_token` from the JSON response, and find your `organization_id` in Zoho Inventory under **Settings → Organization Profile**.

**2. Configure in INTERA**

1. In **Container settings**, select `data_center` matching your Zoho web app domain and fill `organization_id`, `client_id`, `client_secret`, and `refresh_token`.
2. Create the connection in INTERA (no extra connection fields are required) and click **Check connection**.
