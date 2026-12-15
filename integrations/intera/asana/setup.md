1. Open [Asana](https://app.asana.com/), go to **My settings → Apps → Developer console → Personal access tokens**, and create a new token (or create an Enterprise Service Account token in the Admin Console).
2. Paste the token into `accessToken` below. INTERA reads only what that user or service account can see.
3. If the token belongs to multiple workspaces, enter the target workspace name or `gid` in `workspace`.
4. Optionally limit reads to specific projects in `projects` (comma-separated project `gid`s or exact names), and toggle `includeArchivedProjects` or `includeSubtasks` as needed.
5. Click **Check connection** and save.
