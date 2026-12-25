import {
  DEFAULT_CACHE_TTL_SEC,
  DEFAULT_FROM_NAME,
  DEFAULT_SMTP_PORT,
  DEFAULT_SUBJECT_PREFIX,
  DIRECT_API_KIND,
  EMAIL_ADDRESS_SETTING,
  EMAIL_PROVIDER_KEY,
  FROM_EMAIL_SETTING,
  FROM_NAME_SETTING,
  ICON_FILE,
  INTEGRATION_CONTRACT,
  INTEGRATION_ID,
  INTEGRATION_NAME,
  INTEGRATION_VERSION,
  REPLY_TO_SETTING,
  SMTP_AUTH_NONE,
  SMTP_AUTH_PASSWORD,
  SMTP_AUTH_TYPE_SETTING,
  SMTP_HOST_SETTING,
  SMTP_PASSWORD_SETTING,
  SMTP_PORT_SETTING,
  SMTP_SECURITY_SETTING,
  SMTP_SECURITY_STARTTLS,
  SMTP_SECURITY_TLS,
  SMTP_USERNAME_SETTING,
  SUBJECT_PREFIX_SETTING,
  USE_PROFILE_EMAIL_SETTING,
} from './constants';
import type { IIntegrationManifest } from './types';

export const manifest: IIntegrationManifest = {
  id: INTEGRATION_ID,
  name: INTEGRATION_NAME,
  version: INTEGRATION_VERSION,
  compatibility: { integration_contract: INTEGRATION_CONTRACT },
  kind: DIRECT_API_KIND,
  capabilities: [],
  defaultCacheTtlSec: DEFAULT_CACHE_TTL_SEC,
  author: 'Intera',
  description:
    'Sends personal INTERA notifications via your corporate SMTP server over TLS 1.2+ (STARTTLS or Implicit TLS). ' +
    'Outbound SMTP only: no public address, webhooks, or inbound mail access required.',
  iconFile: ICON_FILE,
  messaging_transport_providers: [
    {
      key: EMAIL_PROVIDER_KEY,
      name: 'Email (SMTP)',
      description: {
        en: 'Personal email notifications through your SMTP server over TLS. Outbound only, no public address needed.',
        ru: 'Персональные уведомления по электронной почте через ваш SMTP-сервер по TLS. Только исходящие соединения, публичный адрес не нужен.',
      },
      global_settings: [
        {
          name: SMTP_HOST_SETTING,
          label: { en: 'SMTP host', ru: 'SMTP-сервер' },
          description: {
            en: 'Hostname or IP address of your SMTP server (e.g. smtp.example.com).',
            ru: 'Доменное имя или IP-адрес SMTP-сервера (например, smtp.example.com).',
          },
          kind: 'string',
          required: true,
        },
        {
          name: SMTP_PORT_SETTING,
          label: { en: 'SMTP port', ru: 'Порт SMTP' },
          description: {
            en: '587 for STARTTLS (recommended), 465 for Implicit TLS, or 25 for a TLS-enabled relay.',
            ru: '587 для STARTTLS (рекомендуется), 465 для Implicit TLS или 25 для релея с поддержкой TLS.',
          },
          kind: 'number',
          required: true,
          defaultValue: DEFAULT_SMTP_PORT,
        },
        {
          name: SMTP_SECURITY_SETTING,
          label: { en: 'Encryption', ru: 'Шифрование' },
          description: {
            en: 'TLS 1.2+ with strict certificate verification is always enforced. Unencrypted delivery is not allowed.',
            ru: 'Всегда используется TLS 1.2+ со строгой проверкой сертификата. Отправка без шифрования не допускается.',
          },
          kind: 'enum',
          required: true,
          options: [SMTP_SECURITY_STARTTLS, SMTP_SECURITY_TLS],
          optionLabels: {
            [SMTP_SECURITY_STARTTLS]: {
              en: 'STARTTLS (required upgrade, usually port 587)',
              ru: 'STARTTLS (обязательный переход на TLS, обычно порт 587)',
            },
            [SMTP_SECURITY_TLS]: {
              en: 'Implicit TLS (usually port 465)',
              ru: 'Implicit TLS (обычно порт 465)',
            },
          },
          defaultValue: SMTP_SECURITY_STARTTLS,
        },
        {
          name: SMTP_AUTH_TYPE_SETTING,
          label: { en: 'Authentication', ru: 'Аутентификация' },
          description: {
            en: 'Password negotiates AUTH PLAIN or AUTH LOGIN automatically. Choose None only for trusted TLS relays.',
            ru: 'Режим «Пароль» автоматически выбирает AUTH PLAIN или AUTH LOGIN. Режим «Без аутентификации» — только для доверенных TLS-релеев.',
          },
          kind: 'enum',
          required: true,
          options: [SMTP_AUTH_PASSWORD, SMTP_AUTH_NONE],
          optionLabels: {
            [SMTP_AUTH_PASSWORD]: {
              en: 'Password (AUTH PLAIN / LOGIN)',
              ru: 'Пароль (AUTH PLAIN / LOGIN)',
            },
            [SMTP_AUTH_NONE]: {
              en: 'None (trusted relay)',
              ru: 'Без аутентификации (доверенный релей)',
            },
          },
          defaultValue: SMTP_AUTH_PASSWORD,
        },
        {
          name: SMTP_USERNAME_SETTING,
          label: { en: 'SMTP username', ru: 'Логин SMTP' },
          description: {
            en: 'Account login used for SMTP authentication (often the sender email address).',
            ru: 'Логин для SMTP-аутентификации (часто совпадает с email отправителя).',
          },
          kind: 'string',
          required: true,
          visibleWhen: {
            field: SMTP_AUTH_TYPE_SETTING,
            equals: [SMTP_AUTH_PASSWORD],
          },
        },
        {
          name: SMTP_PASSWORD_SETTING,
          label: { en: 'SMTP password', ru: 'Пароль SMTP' },
          description: {
            en: 'SMTP password or App Password. Stored encrypted by INTERA.',
            ru: 'Пароль SMTP или пароль приложения (App Password). Хранится в INTERA в зашифрованном виде.',
          },
          kind: 'secret',
          required: true,
          visibleWhen: {
            field: SMTP_AUTH_TYPE_SETTING,
            equals: [SMTP_AUTH_PASSWORD],
          },
        },
        {
          name: FROM_EMAIL_SETTING,
          label: { en: 'Sender email', ru: 'Email отправителя' },
          description: {
            en: 'Mailbox address used in From and SMTP MAIL FROM (e.g. notifications@example.com). Some providers (e.g. Google Workspace) rewrite From to the authenticated account unless a Send-As alias or relay is configured.',
            ru: 'Адрес отправителя в заголовке From и MAIL FROM (например, notifications@example.com). Некоторые провайдеры (например, Google Workspace) подменяют From на адрес учётной записи SMTP, если не настроен псевдоним (Send mail as) или релей.',
          },
          kind: 'string',
          required: true,
        },
        {
          name: FROM_NAME_SETTING,
          label: { en: 'Sender name', ru: 'Имя отправителя' },
          description: {
            en: 'Optional display name shown in email clients next to the sender address. Corporate mail servers and clients (Google Workspace, Microsoft 365/Exchange) may replace it with the mailbox directory or contact name.',
            ru: 'Необязательное отображаемое имя отправителя в почтовых клиентах. Корпоративные почтовые серверы и клиенты (Google Workspace, Microsoft 365/Exchange) могут подменять его именем ящика из адресной книги или контактов.',
          },
          kind: 'string',
          defaultValue: DEFAULT_FROM_NAME,
          advanced: true,
        },
        {
          name: REPLY_TO_SETTING,
          label: { en: 'Reply-To email', ru: 'Адрес для ответа (Reply-To)' },
          description: {
            en: 'Optional address where replies should be directed.',
            ru: 'Необязательный адрес, на который должны приходить ответы.',
          },
          kind: 'string',
          advanced: true,
        },
        {
          name: SUBJECT_PREFIX_SETTING,
          label: { en: 'Subject prefix', ru: 'Префикс темы письма' },
          description: {
            en: 'Optional prefix added before [SEVERITY] in the subject line (e.g. [INTERA]).',
            ru: 'Необязательный префикс перед [SEVERITY] в теме письма (например, [INTERA]).',
          },
          kind: 'string',
          defaultValue: DEFAULT_SUBJECT_PREFIX,
          advanced: true,
        },
      ],
      presets: [
        {
          key: 'microsoft-365',
          label: 'Microsoft 365',
          description: {
            en: 'SMTP AUTH must be enabled for the mailbox; with multi-factor sign-in use an app password.',
            ru: 'Для ящика должна быть включена отправка по SMTP (SMTP AUTH); при двухфакторном входе нужен пароль приложения.',
          },
          values: {
            [SMTP_HOST_SETTING]: 'smtp.office365.com',
            [SMTP_PORT_SETTING]: DEFAULT_SMTP_PORT,
            [SMTP_SECURITY_SETTING]: SMTP_SECURITY_STARTTLS,
            [SMTP_AUTH_TYPE_SETTING]: SMTP_AUTH_PASSWORD,
          },
        },
        {
          key: 'google-workspace',
          label: 'Google Workspace',
          description: {
            en: 'Use a Google app password, not the account password.',
            ru: 'Нужен пароль приложения Google, а не пароль от аккаунта.',
          },
          values: {
            [SMTP_HOST_SETTING]: 'smtp.gmail.com',
            [SMTP_PORT_SETTING]: DEFAULT_SMTP_PORT,
            [SMTP_SECURITY_SETTING]: SMTP_SECURITY_STARTTLS,
            [SMTP_AUTH_TYPE_SETTING]: SMTP_AUTH_PASSWORD,
          },
        },
        {
          key: 'zoho-mail',
          label: 'Zoho Mail',
          description: {
            en: 'Server: smtppro.zoho.com for an organization domain (smtppro.zoho.eu in the EU), smtp.zoho.com for a personal mailbox. Uses port 587 with STARTTLS (you can switch to 465 / Implicit TLS under Advanced).',
            ru: 'Сервер: smtppro.zoho.com для домена организации (в ЕС — smtppro.zoho.eu), smtp.zoho.com для личного ящика. Использует порт 587 с STARTTLS (при необходимости можно переключить на 465 / Implicit TLS в «Дополнительно»).',
          },
          values: {
            [SMTP_PORT_SETTING]: DEFAULT_SMTP_PORT,
            [SMTP_SECURITY_SETTING]: SMTP_SECURITY_STARTTLS,
            [SMTP_AUTH_TYPE_SETTING]: SMTP_AUTH_PASSWORD,
          },
        },
        {
          key: 'amazon-ses',
          label: 'Amazon SES',
          description: {
            en: 'Server: email-smtp.<region>.amazonaws.com. Username and password are the SES SMTP credentials, not IAM access keys.',
            ru: 'Сервер: email-smtp.<регион>.amazonaws.com. Логин и пароль — SMTP-учётные данные SES, а не ключи доступа IAM.',
          },
          values: {
            [SMTP_PORT_SETTING]: DEFAULT_SMTP_PORT,
            [SMTP_SECURITY_SETTING]: SMTP_SECURITY_STARTTLS,
            [SMTP_AUTH_TYPE_SETTING]: SMTP_AUTH_PASSWORD,
          },
        },
      ],
      user_settings: [
        {
          name: USE_PROFILE_EMAIL_SETTING,
          label: {
            en: 'Use email address from my INTERA profile',
            ru: 'Использовать email из моего профиля INTERA',
          },
          description: {
            en: 'Send notifications to your INTERA account email. Updates automatically when your profile email changes.',
            ru: 'Отправлять уведомления на email вашей учётной записи INTERA. Обновляется автоматически при смене email профиля.',
          },
          kind: 'boolean',
          defaultValue: true,
        },
        {
          name: EMAIL_ADDRESS_SETTING,
          label: {
            en: 'Notification email address',
            ru: 'Email для уведомлений',
          },
          description: {
            en: 'Custom email address to receive INTERA notifications (e.g. alerts@example.com).',
            ru: 'Собственный адрес электронной почты для получения уведомлений INTERA (например, alerts@example.com).',
          },
          kind: 'string',
          required: true,
          visibleWhen: {
            field: USE_PROFILE_EMAIL_SETTING,
            equals: [false],
          },
        },
      ],
    },
  ],
};
