**Получение учётных данных Powersoft365 API**

1. Запросите API-токен в Powersoft Computer Solutions для нужной компании, базы данных, магазина и станции (контакты в документации: https://doc4api.powersoft365.com/Contact.aspx).
2. Уточните базовый URL API вашей среды: по умолчанию используется `https://api.powersoft365.com`, либо отдельный `https://` адрес, выданный Powersoft.
3. Если планируется использовать нативный источник `ps_sales` с себестоимостью и прибылью по товарам, дополнительно запросите в Powersoft пароль `request_password_365` в кодировке Base64.

**Настройка подключения в INTERA**

1. Вставьте выданный токен в поле **API Token**.
2. Оставьте **API Base URL** равным `https://api.powersoft365.com`, если Powersoft не предоставил отдельный `https://` адрес.
3. При необходимости укажите **Source Company Identifier**, чтобы переопределить идентификатор компании (по умолчанию берётся из `GET /settings`).
4. При необходимости заполните **Sales Cost Password (request_password_365, Base64 — optional, for ps_sales only)**. Без этого пароля проверка соединения и все остальные 11 источников работают в штатном режиме.
5. Нажмите **Check connection** (последовательно проверяются `GET /test_connection`, `GET /test_login` и `GET /settings`) и сохраните подключение.

**Покрытие стандарта и ограничения API**

- Интеграция закрывает 8 подтверждённых таблиц стандарта `financial_accounting@1.0.0`: `fin_organisation`, `fin_accounts`, `fin_bank_accounts`, `fin_currencies`, `fin_tax_rates`, `fin_contacts` (только покупатели), `fin_payments` (только платежи и возвраты покупателей) и `fin_ledger_entries`.
- Таблицы, для которых нет надёжных публичных методов Powersoft365 API (поставщики, закупочные счета, распределения оплат, финансовые отчёты, бюджеты, ageing по клиентам с N+1), намеренно не замаплены — зависящие от них метрики остаются в статусе `not-configured` вместо подстановки нулей.
- Методы `GET /list_journal_entries` и `GET /list_accounting_transactions` в Powersoft365 не поддерживают фильтрацию по датам. Используйте параметры **Maximum pages per endpoint (bounds unfiltered ledger/transaction reads)** (по умолчанию `50`), **Page size (10–500; clamped to 100 for list_accounts)** (по умолчанию `100`) и **Pagination budget in seconds (5–25)** (по умолчанию `20`), чтобы чтение укладывалось в 30-секундный таймаут INTERA Core.
- Для источников с фильтром по датам (`ps_customer_receipts`, `ps_sales`, `ps_loyalty_invoices`) без явной нижней границы в фильтре метрики используется **Default history days (when a query has no start date)** (по умолчанию `90`).
