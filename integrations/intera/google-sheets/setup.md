1. Open the [Google Cloud Console](https://console.cloud.google.com/) and select or create a project.
2. Go to **APIs & Services → Library**, search for **Google Sheets API**, and click **Enable**.
3. Go to **IAM & Admin → Service Accounts → Create Service Account** (no project-level IAM roles are required), then open the service account → **Keys → Add Key → Create new key → JSON** and download the JSON key file.
4. Open the target spreadsheet in Google Sheets, click **Share**, and grant **Viewer** access to the service account's `client_email` address from the JSON key file.
5. Paste the spreadsheet URL (or spreadsheet ID) into **Spreadsheet**, paste the entire JSON key file contents into **Service account key**, and click **Check connection** and save.

Requires outbound HTTPS from INTERA Core to `oauth2.googleapis.com` and `sheets.googleapis.com`. Domain-wide delegation (`sub`) is not used; re-save the connection after adding tabs or editing header rows to refresh provisioned schemas.
