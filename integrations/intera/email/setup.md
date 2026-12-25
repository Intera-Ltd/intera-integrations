**Administrator setup**

1. Prepare an SMTP account (or App Password) on your corporate mail server or SMTP provider (such as Microsoft 365, Google Workspace, Zoho Mail, Amazon SES, Mailgun, SendGrid, or Postmark).
2. Pick your **Service** (Microsoft 365, Google Workspace, Zoho Mail, Amazon SES): INTERA fills in **SMTP port**, **Encryption**, and **Authentication** (and **SMTP host** for Microsoft 365 and Google Workspace) and folds them under **Advanced**. For any other server choose **Other**.
3. For **Zoho Mail**, **Amazon SES**, or **Other**, enter **SMTP host** (hostname or IP address without `smtp://` or port). With **Other**, also set **SMTP port**, **Encryption** (`STARTTLS` for port `587` or `Implicit TLS` for port `465`), and **Authentication** (**Password**, or **None** only for a trusted TLS-protected SMTP relay). Unencrypted delivery is not allowed: TLS 1.2+ with valid certificates is always enforced.
4. When using **Password** authentication (selected automatically by service presets), fill in **SMTP username** and **SMTP password** (INTERA negotiates `AUTH PLAIN` or `AUTH LOGIN` automatically).
5. Set **Sender email** to an address your SMTP server allows this account to send from, and optionally adjust **Sender name**, **Reply-To email**, and **Subject prefix** under **Advanced**. Google Workspace rewrites **Sender email** to the authenticated mailbox unless a Send-As alias or relay is configured; Microsoft 365 does not deliver such mail and returns it with error `5.7.60` unless the mailbox has the **Send As** permission. Email clients may show the directory or contact name instead of **Sender name**.
6. Click **Check connection** to verify TCP reachability, TLS/STARTTLS certificate validation, and SMTP authentication without sending an email, then click **Connect**.

**User setup**

1. Open **Profile → Notifications** in INTERA and turn on the Email (SMTP) channel.
2. By default, **Use email address from my INTERA profile** is enabled and notifications go to your INTERA account email automatically (updating whenever your profile email changes).
3. To receive notifications at a different address, turn off **Use email address from my INTERA profile**, enter your **Notification email address**, and click **Save settings**.
4. Click **Send test message** to verify end-to-end delivery through your SMTP server.

Outbound SMTP over TLS only: INTERA does not require a public address, inbound webhooks, or mailbox read access. Configure SPF, DKIM, and DMARC in your mail domain DNS for best deliverability.
