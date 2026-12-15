1. Откройте [Slack App Management](https://api.slack.com/apps) и нажмите **Create New App → From a manifest**.
2. Выберите рабочее пространство Slack и вставьте этот манифест (запрашивает только `chat:write` и `im:write`, вкладка Messages в режиме только чтения):

   <!-- include: slack-app-manifest.yaml -->

3. Создайте приложение, нажмите **Install to Workspace** и скопируйте **Bot User OAuth Token** (`xoxb-...`) из раздела **OAuth & Permissions**.
4. Вставьте токен ниже и нажмите **Подключить** (или **Проверить подключение**).
5. Пользователи указывают свой **Slack Member ID** (**Профиль → ⋮ → Копировать ID участника**, например `U0123ABCD`) в INTERA в разделе **Профиль → Уведомления**.

Только исходящий HTTPS: публичный адрес INTERA не нужен, сообщения из Slack не читаются.
