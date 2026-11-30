import type { IDataSourceGlobalProvision } from '../types';

/**
 * Customer Support Management (`csm@1.0.0`) Integration Standard provisions by
 * API source id (`ZendeskSources.*`).
 *
 * Every mapped local column exists on the corresponding `zendesk_<apiSource>`
 * datasource and is 1:1 injective (`1 global field ↔ 1 local field`). Optional
 * CSM fields that Zendesk does not expose natively (`ticket_comments.updated_at`,
 * `customers.customer_code/email/phone`, `request_types.description/category`)
 * are intentionally left unmapped so Core's eligibility resolver only blocks
 * metrics that actually reference them.
 */
export const ZENDESK_CSM_PROVISIONS: Readonly<Record<string, IDataSourceGlobalProvision>> = {
  tickets: {
    integrationStandardId: 'csm.tickets',
    fieldMap: {
      ticket_id: 'ticket_id',
      ticket_number: 'ticket_number',
      subject: 'subject',
      description: 'description',
      status: 'csm_status',
      status_original: 'status',
      priority: 'priority',
      type: 'type',
      request_type_id: 'ticket_form_id',
      channel: 'csm_channel',
      customer_id: 'organization_id',
      requester_id: 'requester_id',
      assignee_id: 'assignee_id',
      group_id: 'group_id',
      created_at: 'created_at',
      updated_at: 'updated_at',
      first_response_at: 'first_response_at',
      solved_at: 'solved_at',
      closed_at: 'closed_at',
      due_at: 'due_at',
      tags: 'tags',
      external_reference: 'external_id',
      ticket_url: 'url',
    },
  },
  ticket_metrics: {
    integrationStandardId: 'csm.ticket_metrics',
    fieldMap: {
      metric_id: 'metric_id',
      ticket_id: 'ticket_id',
      created_at: 'created_at',
      updated_at: 'updated_at',
      assigned_at: 'assigned_at',
      initially_assigned_at: 'initially_assigned_at',
      solved_at: 'solved_at',
      status_updated_at: 'status_updated_at',
      assignee_updated_at: 'assignee_updated_at',
      requester_updated_at: 'requester_updated_at',
      latest_comment_added_at: 'latest_comment_added_at',
      assignee_stations: 'assignee_stations',
      group_stations: 'group_stations',
      reopens: 'reopens',
      replies: 'replies',
      reply_time_business_minutes: 'reply_time_business_minutes',
      reply_time_calendar_minutes: 'reply_time_calendar_minutes',
      first_resolution_business_minutes: 'first_resolution_business_minutes',
      first_resolution_calendar_minutes: 'first_resolution_calendar_minutes',
      full_resolution_business_minutes: 'full_resolution_business_minutes',
      full_resolution_calendar_minutes: 'full_resolution_calendar_minutes',
      requester_wait_business_minutes: 'requester_wait_business_minutes',
      requester_wait_calendar_minutes: 'requester_wait_calendar_minutes',
      agent_wait_business_minutes: 'agent_wait_business_minutes',
      agent_wait_calendar_minutes: 'agent_wait_calendar_minutes',
      on_hold_business_minutes: 'on_hold_business_minutes',
      on_hold_calendar_minutes: 'on_hold_calendar_minutes',
    },
  },
  ticket_comments: {
    integrationStandardId: 'csm.ticket_comments',
    fieldMap: {
      comment_id: 'comment_id',
      ticket_id: 'ticket_id',
      author_id: 'author_id',
      body: 'plain_body',
      is_public: 'public',
      created_at: 'created_at',
      channel: 'csm_channel',
    },
  },
  ticket_audits: {
    integrationStandardId: 'csm.ticket_events',
    fieldMap: {
      event_id: 'event_id',
      ticket_id: 'ticket_id',
      actor_id: 'actor_id',
      event_type: 'event_type',
      field_name: 'field_name',
      old_value: 'old_value',
      new_value: 'new_value',
      created_at: 'created_at',
    },
  },
  organizations: {
    integrationStandardId: 'csm.customers',
    fieldMap: {
      customer_id: 'organization_id',
      customer_name: 'name',
      domain: 'domain_names',
      description: 'details',
      created_at: 'created_at',
      updated_at: 'updated_at',
      external_reference: 'external_id',
    },
  },
  users: {
    integrationStandardId: 'csm.users',
    fieldMap: {
      user_id: 'user_id',
      user_name: 'name',
      email: 'email',
      phone: 'phone',
      role: 'csm_role',
      customer_id: 'organization_id',
      is_active: 'is_active',
      created_at: 'created_at',
      updated_at: 'updated_at',
    },
  },
  groups: {
    integrationStandardId: 'csm.groups',
    fieldMap: {
      group_id: 'group_id',
      group_name: 'name',
      description: 'description',
      is_active: 'is_active',
    },
  },
  group_memberships: {
    integrationStandardId: 'csm.group_memberships',
    fieldMap: {
      membership_id: 'membership_id',
      user_id: 'user_id',
      group_id: 'group_id',
      is_default: 'is_default',
      created_at: 'created_at',
      updated_at: 'updated_at',
    },
  },
  ticket_forms: {
    integrationStandardId: 'csm.request_types',
    fieldMap: {
      request_type_id: 'ticket_form_id',
      request_type_name: 'display_name',
      is_active: 'active',
    },
  },
  ticket_sla: {
    integrationStandardId: 'csm.ticket_slas',
    fieldMap: {
      sla_id: 'sla_id',
      ticket_id: 'ticket_id',
      sla_name: 'sla_name',
      target_minutes: 'target_minutes',
      elapsed_minutes: 'elapsed_minutes',
      remaining_minutes: 'remaining_minutes',
      is_breached: 'is_breached',
      started_at: 'started_at',
      completed_at: 'completed_at',
    },
  },
  ticket_attachments: {
    integrationStandardId: 'csm.ticket_attachments',
    fieldMap: {
      attachment_id: 'attachment_id',
      ticket_id: 'ticket_id',
      comment_id: 'comment_id',
      file_name: 'file_name',
      content_type: 'content_type',
      size_bytes: 'size_bytes',
      download_url: 'download_url',
      created_at: 'created_at',
    },
  },
  satisfaction_ratings: {
    integrationStandardId: 'csm.ticket_satisfaction',
    fieldMap: {
      rating_id: 'rating_id',
      ticket_id: 'ticket_id',
      rating: 'score',
      score: 'score_percent',
      comment: 'comment',
      created_at: 'created_at',
    },
  },
};
