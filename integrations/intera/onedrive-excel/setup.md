**1. Register an Entra ID app (least privilege)**

1. Open the [Microsoft Entra admin center](https://entra.microsoft.com/), go to **Identity → Applications → App registrations → New registration** (single-tenant in your directory), and note the **Directory (tenant) ID** (`tenant_id`) and **Application (client) ID** (`client_id`).
2. Go to **Certificates & secrets → Client secrets → New client secret** and copy the secret **Value** (`client_secret` — shown once; do not copy the Secret ID).
3. Go to **API permissions → Add a permission → Microsoft Graph → Application permissions**, select `Files.SelectedOperations.Selected` (item-scoped, recommended) or `Sites.Selected` (site-scoped) instead of tenant-wide `Files.Read.All`, and click **Grant admin consent**.

**2. Locate `drive_id` and `item_id`**

1. Sign in to [Graph Explorer](https://developer.microsoft.com/en-us/graph/graph-explorer) as a user who can read the workbook and run one of these queries:

   ```http
   GET https://graph.microsoft.com/v1.0/me/drive/root:/path/to/Workbook.xlsx?$select=id,parentReference
   ```

   ```http
   GET https://graph.microsoft.com/v1.0/shares/u!<base64url-sharing-url>/driveItem?$select=id,parentReference
   ```

2. From the response, copy `parentReference.driveId` into `drive_id` (`b!...`) and `id` into `item_id` (`01...`).

**3. Grant read access to the workbook (or site)**

1. As a site/library owner or SharePoint administrator, grant the app `read` permission on the workbook (or on `POST /sites/{site-id}/permissions` when using `Sites.Selected`):

   ```http
   POST https://graph.microsoft.com/v1.0/drives/{drive-id}/items/{item-id}/permissions
   Content-Type: application/json

   {
     "roles": ["read"],
     "grantedToV2": {
       "application": {
         "id": "<client-id>"
       }
     }
   }
   ```

2. Fill `tenant_id`, `client_id`, `client_secret`, `drive_id`, `item_id`, and optional `sheet_name` below, then click **Check connection** and save.

Requires outbound HTTPS from INTERA Core to `login.microsoftonline.com`, `graph.microsoft.com`, and `<tenant>.sharepoint.com`. Personal Microsoft accounts (`consumers`) are not supported; only `.xlsx` workbooks are accepted.
