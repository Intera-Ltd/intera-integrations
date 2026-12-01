using Intera.Common.Infrastructure.Query;
using System.Diagnostics.CodeAnalysis;
using System.Globalization;
using System.Text.Json.Serialization;

namespace Intera.JiraServiceManagement.Api.Models;

[JsonConverter(typeof(JsonStringEnumConverter<JsmFieldType>))]
public enum JsmFieldType
{
    Text,
    Number,
    Date,
    Flag
}

public sealed record JsmField(
    string Name,
    JsmFieldType Type,
    string Label,
    string? Lookup = null,
    string? LookupValue = null,
    string? LookupLabel = null);

public sealed record JsmSource(string Id, string Name, string Description, IReadOnlyList<JsmField> Fields, bool CustomFields = false)
{
    [JsonIgnore]
    public IReadOnlyDictionary<string, InMemoryQueryField> Allowlist { get; } = CustomFields
        ? new JsmCustomFieldAllowlist(InMemoryQueryFieldsBuilder.Build([.. Fields.Select(static field => field.Name)]))
        : InMemoryQueryFieldsBuilder.Build([.. Fields.Select(static field => field.Name)]);
}

/// <summary>
/// Single source of truth for all 20 Jira Service Management data sources (12 <c>css@1.0.0</c> standard-mapped
/// sources + 8 JSM-specific companion sources), their typed columns, lookups, and metadata fields.
/// </summary>
public static class JsmSources
{
    // 12 CSS standard-mapped sources
    public const string Tickets = "tickets";
    public const string TicketMetrics = "ticket_metrics";
    public const string TicketComments = "ticket_comments";
    public const string TicketEvents = "ticket_events";
    public const string Organizations = "organizations";
    public const string Users = "users";
    public const string Groups = "groups";
    public const string GroupMemberships = "group_memberships";
    public const string RequestTypes = "request_types";
    public const string TicketSlas = "ticket_slas";
    public const string TicketAttachments = "ticket_attachments";
    public const string SatisfactionRatings = "satisfaction_ratings";

    // 8 JSM-specific companion sources
    public const string ServiceDesks = "service_desks";
    public const string Queues = "queues";
    public const string QueueTickets = "queue_tickets";
    public const string Statuses = "statuses";
    public const string CustomFields = "custom_fields";
    public const string OrganizationUsers = "organization_users";
    public const string TicketOrganizations = "ticket_organizations";
    public const string TicketParticipants = "ticket_participants";

    public const string CloudIdField = "jira_cloud_id";
    public const string SiteUrlField = "jira_site_url";
    public const string SourceSystemField = "source_system";
    public const string SourceUpdatedAtField = "source_updated_at";
    public const string SyncedAtField = "intera_synced_at";

    public const string CustomFieldPrefix = "customfield_";

    public static readonly IReadOnlyList<JsmField> Metadata =
    [
        T(CloudIdField, "Jira cloud ID"),
        T(SiteUrlField, "Jira site"),
        T(SourceSystemField, "Source system"),
        D(SourceUpdatedAtField, "Updated in Jira"),
        D(SyncedAtField, "Read from Jira")
    ];

    private const string BoundNote =
        " Scoped to the configured Service Desks and JQL scope; reads past `Jsm:MaxTicketsPerRead` (20 000) tickets are refused rather than truncated.";

    public static readonly IReadOnlyList<JsmSource> All =
    [
        Source(Tickets, "Tickets",
            "Customer support requests in selected Service Desks (`POST /rest/api/3/search/jql` enriched with JSM request types, organizations, channel, SLA first response, and status transitions)." + BoundNote,
            [
                Ticket(), T("ticket_number", "Ticket number"), ServiceDesk(), T("project_id", "Project ID"), T("project_key", "Project key"),
                T("subject", "Subject"), T("description", "Description"),
                StatusRef(), T("status_name", "Status"), T("css_status", "CSS status"), T("status_category_key", "Status category key"),
                T("priority_id", "Priority ID"), T("priority_name", "Priority"), T("css_priority", "CSS priority"),
                T("issue_type_id", "Issue type ID"), T("issue_type_name", "Issue type"),
                RequestType(), T("request_type_name", "Request type"),
                T("raw_channel", "Raw channel"), T("css_channel", "CSS channel"),
                Organization(), T("organization_ids", "Organization IDs"),
                User("requester_id", "Requester ID"), T("requester_name", "Requester"),
                User("assignee_id", "Assignee ID"), T("assignee_name", "Assignee"),
                Group(), T("group_name", "Group"),
                D("created_at", "Created"), D("updated_at", "Updated"), D("first_response_at", "First response"),
                D("solved_at", "Solved"), D("closed_at", "Closed"), D("due_at", "Due"),
                T("tags", "Tags"), T("external_reference", "External reference"), T("ticket_url", "Ticket URL"), T("portal_url", "Portal URL")
            ],
            customFields: true),

        Source(TicketMetrics, "Ticket metrics",
            "Calculated support lifecycle metrics per ticket: SLA business durations, calendar reply/resolution/wait/on-hold durations, reopens, public agent replies, and station counts." + BoundNote,
            [
                T("metric_id", "Metric ID"), Ticket(),
                D("created_at", "Created"), D("updated_at", "Updated"), D("assigned_at", "Assigned"),
                D("initially_assigned_at", "Initially assigned"), D("solved_at", "Solved"),
                D("status_updated_at", "Status updated"), D("assignee_updated_at", "Assignee updated"),
                D("requester_updated_at", "Requester updated"), D("latest_comment_added_at", "Latest comment added"),
                N("assignee_stations", "Assignee stations"), N("group_stations", "Group stations"),
                N("reopens", "Reopens"), N("replies", "Public agent replies"),
                .. MinuteFields("reply_time", "First reply time"),
                .. MinuteFields("first_resolution", "First resolution time"),
                .. MinuteFields("full_resolution", "Full resolution time"),
                .. MinuteFields("requester_wait", "Requester wait time"),
                .. MinuteFields("agent_wait", "Agent wait time"),
                .. MinuteFields("on_hold", "On-hold time")
            ]),

        Source(TicketComments, "Ticket comments",
            "Public customer replies and internal agent comments (`GET /rest/servicedeskapi/request/{id}/comment`), capped at `Jsm:MaxFanoutTickets` tickets per read." + BoundNote,
            [
                Comment(), Ticket(), T("ticket_number", "Ticket number"),
                User("author_id", "Author ID"), T("author_name", "Author"),
                T("body", "Body"), F("is_public", "Public"),
                D("created_at", "Created"), D("updated_at", "Updated"),
                T("raw_channel", "Raw channel"), T("css_channel", "CSS channel")
            ]),

        Source(TicketEvents, "Ticket events",
            "Flattened field change history (`POST /rest/api/3/changelog/bulkfetch`): one row per changed field with stable composite `event_id`." + BoundNote,
            [
                T("event_id", "Event ID"), T("changelog_id", "Changelog ID"), Ticket(), T("ticket_number", "Ticket number"),
                User("actor_id", "Actor ID"), T("actor_name", "Actor"),
                T("event_type", "Event type"), T("field_id", "Field ID"), T("field_name", "Field name"),
                T("old_value", "Previous value"), T("new_value", "New value"), D("created_at", "Created")
            ]),

        Source(Organizations, "Organizations",
            "Customer organizations in Jira Service Management (`GET /rest/servicedeskapi/organization` or `/servicedesk/{id}/organization`), mapped to `css.customers`.",
            [
                Organization(), T("name", "Organization name"), T("customer_code", "Customer code"),
                T("domain", "Domain"), T("email", "Email"), T("phone", "Phone"), T("description", "Description"),
                D("created_at", "Created"), D("updated_at", "Updated"), T("external_reference", "External reference")
            ]),

        Source(Users, "Users",
            "Users associated with selected Service Desks (`GET /rest/api/3/users/search`, `/servicedesk/{id}/customer`, `/organization/{id}/user`, and project roles/assignable agents) with role resolved from JSM permissions.",
            [
                User("user_id", "User ID"), T("user_name", "Name"), T("email", "Email"), T("phone", "Phone"),
                T("account_type", "Account type"), T("css_role", "CSS role"),
                Organization(), F("is_active", "Active"), T("timezone", "Time zone"), T("locale", "Locale"),
                D("created_at", "Created"), D("updated_at", "Updated")
            ]),

        Source(Groups, "Groups",
            "Support groups (`GET /rest/api/3/group/bulk`).",
            [
                Group(), T("name", "Group name"), T("description", "Description"), F("is_active", "Active")
            ]),

        Source(GroupMemberships, "Group memberships",
            "User memberships in Jira groups (`GET /rest/api/3/group/member`). Requires Jira Administrator / Browse Users permission.",
            [
                T("membership_id", "Membership ID"), User("user_id", "User ID"), Group(),
                F("is_default", "Default"), F("is_active", "Active user"),
                D("created_at", "Created"), D("updated_at", "Updated")
            ]),

        Source(RequestTypes, "Request types",
            "Customer portal request types (`GET /rest/servicedeskapi/servicedesk/{id}/requesttype` + `requesttypegroup`) with portal group categories.",
            [
                RequestType(), T("request_type_name", "Request type"), ServiceDesk(), T("portal_id", "Portal ID"),
                T("issue_type_id", "Issue type ID"), T("description", "Description"), T("help_text", "Help text"),
                T("category", "Category"), F("is_active", "Active")
            ]),

        Source(TicketSlas, "Ticket SLAs",
            "One row per SLA cycle (`completedCycles` and `ongoingCycle`) across SLA metrics on tickets in scope, using Jira's own working-calendar millisecond counters.",
            [
                T("sla_id", "SLA ID"), Ticket(), T("ticket_number", "Ticket number"),
                T("sla_metric_id", "SLA metric ID"), T("sla_name", "SLA name"), T("cycle_type", "Cycle type"),
                N("target_minutes", "Target, minutes"), N("elapsed_minutes", "Elapsed, minutes"), N("remaining_minutes", "Remaining, minutes"),
                F("is_breached", "Breached"), F("is_paused", "Paused"), F("within_calendar_hours", "Within calendar hours"),
                D("started_at", "Started"), D("completed_at", "Completed")
            ]),

        Source(TicketAttachments, "Ticket attachments",
            "Attachment metadata (`GET /rest/servicedeskapi/request/{id}/attachment` and comment links) without downloading file bytes or exposing tokens in URLs.",
            [
                T("attachment_id", "Attachment ID"), Ticket(), T("ticket_number", "Ticket number"), Comment(),
                User("author_id", "Author ID"), T("file_name", "File name"), T("content_type", "Content type"),
                N("size_bytes", "Size, bytes"), T("download_url", "Download URL"), D("created_at", "Created")
            ]),

        Source(SatisfactionRatings, "Satisfaction ratings",
            "Customer satisfaction (CSAT) ratings on tickets in scope (`Satisfaction` field and `/rest/servicedeskapi/request/{id}/feedback`), normalized to 0..100 (`(stars - 1) * 25`).",
            [
                T("rating_id", "Rating ID"), Ticket(), T("ticket_number", "Ticket number"),
                N("raw_rating", "Raw rating (1..5)"), T("css_rating", "CSS rating"), N("score_percent", "Score (0..100)"),
                T("comment", "Comment"), D("created_at", "Created")
            ]),

        // JSM-specific companion sources
        Source(ServiceDesks, "Service desks",
            "Jira Service Management service desks (`GET /rest/servicedeskapi/servicedesk` enriched with `/rest/api/3/project/search`).",
            [
                ServiceDesk(), T("project_id", "Project ID"), T("project_key", "Project key"), T("project_name", "Project name"),
                User("lead_account_id", "Lead account ID"), T("lead_name", "Lead"), T("description", "Description"),
                T("portal_url", "Portal URL"), F("archived", "Archived")
            ]),

        Source(Queues, "Queues",
            "Service desk agent queues (`GET /rest/servicedeskapi/servicedesk/{id}/queue?includeCount=true`).",
            [
                Queue(), T("raw_queue_id", "Raw queue ID"), ServiceDesk(), T("project_key", "Project key"),
                T("queue_name", "Queue"), T("jql", "Queue JQL"), T("fields", "Displayed fields"), N("issue_count", "Issue count")
            ]),

        Source(QueueTickets, "Queue tickets",
            "Many-to-many membership between queues and tickets (`GET /rest/servicedeskapi/servicedesk/{id}/queue/{queueId}/issue`).",
            [
                T("queue_ticket_id", "Queue ticket ID"), Queue(), ServiceDesk(), T("queue_name", "Queue"),
                Ticket(), T("ticket_number", "Ticket number")
            ]),

        Source(Statuses, "Statuses",
            "Workflow statuses (`GET /rest/api/3/status`) with their category and normalized `css_status`.",
            [
                StatusRef(), T("name", "Status"), T("css_status", "CSS status"), T("description", "Description"),
                T("status_category_id", "Status category ID"), T("status_category_key", "Status category key"),
                T("status_category_name", "Status category"), T("scope_type", "Scope"), T("scope_project_id", "Scope project ID")
            ]),

        Source(CustomFields, "Custom fields",
            "System and custom fields of the site (`GET /rest/api/3/field`) and their column names on `jsm_tickets`.",
            [
                T("field_id", "Field ID"), T("field_key", "Field key"), T("field_name", "Field"), F("custom", "Custom"),
                T("field_type", "Type"), T("items_type", "Item type"), F("searchable", "Searchable"),
                F("navigable", "Navigable"), F("orderable", "Orderable"), T("custom_type", "Custom type"),
                T("custom_id", "Custom ID"), T("clause_names", "JQL names"), T("ticket_column", "Column in tickets")
            ]),

        Source(OrganizationUsers, "Organization users",
            "Many-to-many membership between JSM organizations and users (`GET /rest/servicedeskapi/organization/{id}/user`).",
            [
                T("organization_user_id", "Organization user ID"), Organization(), T("organization_name", "Organization"),
                User("user_id", "User ID"), T("user_name", "Name"), T("email", "Email"), F("is_active", "Active")
            ]),

        Source(TicketOrganizations, "Ticket organizations",
            "Many-to-many link between tickets in scope and customer organizations (`Organizations` field).",
            [
                T("ticket_organization_id", "Ticket organization ID"), Ticket(), T("ticket_number", "Ticket number"),
                ServiceDesk(), Organization(), T("organization_name", "Organization")
            ]),

        Source(TicketParticipants, "Ticket participants",
            "Additional request participants on tickets in scope (`Request participants` field).",
            [
                T("ticket_participant_id", "Ticket participant ID"), Ticket(), T("ticket_number", "Ticket number"),
                ServiceDesk(), User("user_id", "User ID"), T("user_name", "Name"), T("email", "Email"), F("is_active", "Active")
            ])
    ];

    public static readonly IReadOnlyDictionary<string, JsmSource> ById =
        All.ToDictionary(static source => source.Id, StringComparer.OrdinalIgnoreCase);

    public static bool IsCustomFieldColumn(string name) =>
        name.Length > CustomFieldPrefix.Length
        && name.StartsWith(CustomFieldPrefix, StringComparison.OrdinalIgnoreCase)
        && name.AsSpan(CustomFieldPrefix.Length).IndexOfAnyExceptInRange('0', '9') < 0;

    public static IReadOnlyDictionary<string, object?> Project(JsmSource source, IReadOnlyDictionary<string, object?> row)
    {
        ArgumentNullException.ThrowIfNull(source);
        ArgumentNullException.ThrowIfNull(row);

        var projected = new Dictionary<string, object?>(source.Fields.Count, StringComparer.OrdinalIgnoreCase);

        foreach (var field in source.Fields)
        {
            projected[field.Name] = row.TryGetValue(field.Name, out var value) ? value : null;
        }

        if (source.CustomFields)
        {
            foreach (var (name, value) in row)
            {
                if (IsCustomFieldColumn(name))
                {
                    projected[name] = value;
                }
            }
        }

        return projected;
    }

    private static JsmSource Source(string id, string name, string description, IEnumerable<JsmField> fields, bool customFields = false) =>
        new(id, name, description, [.. fields, .. Metadata], customFields);

    private static IEnumerable<JsmField> MinuteFields(string stem, string label) =>
    [
        N($"{stem}_business_minutes", $"{label}, business minutes"),
        N($"{stem}_calendar_minutes", $"{label}, calendar minutes")
    ];

    private static JsmField T(string name, string label) => new(name, JsmFieldType.Text, label);

    private static JsmField N(string name, string label) => new(name, JsmFieldType.Number, label);

    private static JsmField D(string name, string label) => new(name, JsmFieldType.Date, label);

    private static JsmField F(string name, string label) => new(name, JsmFieldType.Flag, label);

    private static JsmField Ticket(string name = "ticket_id", string label = "Ticket ID") =>
        new(name, JsmFieldType.Text, label, Tickets, "ticket_id", "ticket_number");

    private static JsmField Comment(string name = "comment_id", string label = "Comment ID") =>
        new(name, JsmFieldType.Text, label, TicketComments, "comment_id", "comment_id");

    private static JsmField User(string name, string label) =>
        new(name, JsmFieldType.Text, label, Users, "user_id", "user_name");

    private static JsmField Organization(string name = "organization_id", string label = "Organization ID") =>
        new(name, JsmFieldType.Text, label, Organizations, "organization_id", "name");

    private static JsmField Group(string name = "group_id", string label = "Group ID") =>
        new(name, JsmFieldType.Text, label, Groups, "group_id", "name");

    private static JsmField RequestType(string name = "request_type_id", string label = "Request type ID") =>
        new(name, JsmFieldType.Text, label, RequestTypes, "request_type_id", "request_type_name");

    private static JsmField ServiceDesk(string name = "service_desk_id", string label = "Service desk ID") =>
        new(name, JsmFieldType.Text, label, ServiceDesks, "service_desk_id", "project_name");

    private static JsmField Queue(string name = "queue_id", string label = "Queue ID") =>
        new(name, JsmFieldType.Text, label, Queues, "queue_id", "queue_name");

    private static JsmField StatusRef(string name = "status_id", string label = "Status ID") =>
        new(name, JsmFieldType.Text, label, Statuses, "status_id", "name");
}

internal sealed class JsmCustomFieldAllowlist(IReadOnlyDictionary<string, InMemoryQueryField> fields) : IReadOnlyDictionary<string, InMemoryQueryField>
{
    public InMemoryQueryField this[string key] => TryGetValue(key, out var field) ? field : throw new KeyNotFoundException(key);

    public IEnumerable<string> Keys => fields.Keys.Append(JsmSources.CustomFieldPrefix + "*");

    public IEnumerable<InMemoryQueryField> Values => fields.Values;

    public int Count => fields.Count;

    public bool ContainsKey(string key) => TryGetValue(key, out _);

    public bool TryGetValue(string key, [MaybeNullWhen(false)] out InMemoryQueryField value)
    {
        if (fields.TryGetValue(key, out value))
        {
            return true;
        }

        if (JsmSources.IsCustomFieldColumn(key))
        {
            var name = key.ToLower(CultureInfo.InvariantCulture);
            value = new InMemoryQueryField(name, row => row.TryGetValue(name, out var cell) ? cell : null);
            return true;
        }

        value = null;
        return false;
    }

    public IEnumerator<KeyValuePair<string, InMemoryQueryField>> GetEnumerator() => fields.GetEnumerator();

    System.Collections.IEnumerator System.Collections.IEnumerable.GetEnumerator() => GetEnumerator();
}
