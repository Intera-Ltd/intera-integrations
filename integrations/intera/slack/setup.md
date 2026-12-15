1. Open [Slack App Management](https://api.slack.com/apps) and click **Create New App → From a manifest**.
2. Pick your Slack workspace and paste this manifest (grants only `chat:write` and `im:write` with the Messages tab in read-only mode):

   <!-- include: slack-app-manifest.yaml -->

3. Create the app, click **Install to Workspace**, and copy the **Bot User OAuth Token** (`xoxb-...`) from **OAuth & Permissions**.
4. Paste the token below and click **Connect** (or **Check connection**).
5. Each user enters their **Slack Member ID** (**Profile → ⋮ → Copy member ID**, e.g. `U0123ABCD`) in INTERA under **Profile → Notifications**.

Outbound HTTPS only: INTERA does not need a public address and never reads Slack messages.
