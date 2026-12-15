1. Enter the target GitHub organization or user login in **Owner**, and choose **Authentication type** below (`token` or `github_app`).

**Option A: Fine-grained Personal Access Token (`token`)**

1. Open [GitHub Fine-grained tokens](https://github.com/settings/personal-access-tokens/new), set **Resource owner** to the target organization or user, and choose the repositories to monitor.
2. Grant **Read-only** repository permissions for **Metadata**, **Contents**, **Actions**, **Deployments**, **Pull requests**, **Issues**, **Dependabot alerts**, **Code scanning alerts**, and **Secret scanning alerts** (omit alert scopes if you do not use those sources).
3. Generate the token and paste it into **Personal access token**.

**Option B: GitHub App (`github_app`)**

1. Create a GitHub App under the organization's **Settings → Developer settings → GitHub Apps** with the same **Read-only** repository permissions, generate a `.pem` private key, and install the app on the target organization or user.
2. Enter the App ID (or Client ID) in **GitHub App — App ID (or Client ID)**, paste the full `.pem` file contents into **GitHub App — private key**, and leave **GitHub App — installation ID** empty to auto-detect the installation on **Owner**.

**Optional settings**

- Set **Repositories to read** (comma-separated names) to narrow scope, **Days of history** (default `30`) for default lookback, **Read the contents of archived repositories too** to include archived repos, and **API URL** (`https://<host>/api/v3`) only for GitHub Enterprise Server.
- Click **Check connection** and save.
