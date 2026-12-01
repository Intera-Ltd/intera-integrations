using Intera.Common.Infrastructure.Atlassian;
using Intera.Common.Infrastructure.Query;
using Intera.Common.Models.Query;
using Intera.JiraServiceManagement.Api.Clients;
using Intera.JiraServiceManagement.Api.Models;
using Intera.JiraServiceManagement.Api.Options;
using Microsoft.Extensions.Options;
using System.Globalization;
using System.Text.Json;

namespace Intera.JiraServiceManagement.Api.Services;

using Row = Dictionary<string, object?>;
using Rows = IReadOnlyList<IReadOnlyDictionary<string, object?>>;

public sealed record JsmCustomFieldDescriptor(string Name, string Label, JsmFieldType Type, string? CustomType);

public interface IJsmDataService
{
    Task<Rows> LoadAsync(
        JsmSource source,
        QueryRequest? query,
        string? site,
        string? instanceServiceDesks,
        string? instanceScope,
        CancellationToken cancellationToken);

    Task<IReadOnlyList<JsmCustomFieldDescriptor>> GetTicketCustomFieldsAsync(string? site, CancellationToken cancellationToken);
}

/// <summary>
/// Builds rows for all 20 Jira Service Management data sources across <c>/rest/servicedeskapi/*</c> and <c>/rest/api/3/*</c>.
/// </summary>
public sealed partial class JsmDataService(
    JsmClient client,
    IOptionsMonitor<JsmOptions> options,
    ILogger<JsmDataService> logger) : IJsmDataService
{
    internal const string RequestTypeCustomType = "com.atlassian.servicedesk:vp-origin";
    internal const string OrganizationsCustomType = "com.atlassian.servicedesk:sd-customer-organizations";
    internal const string ParticipantsCustomType = "com.atlassian.servicedesk:sd-request-participants";
    internal const string SatisfactionCustomType = "com.atlassian.servicedesk:sd-request-feedback";
    internal const string SatisfactionDateCustomType = "com.atlassian.servicedesk:sd-request-feedback-date";
    internal const string SlaCustomType = "com.atlassian.servicedesk:sd-sla-field";
    internal const string SprintCustomType = "com.pyxis.greenhopper.jira:gh-sprint";

    internal const string ChannelPropertyKey = "request.channel.type";
    internal const string FeedbackCommentPropertyKey = "service-request-feedback-comment";

    private static readonly HashSet<string> InternalJsmCustomTypes = new(StringComparer.Ordinal)
    {
        RequestTypeCustomType,
        OrganizationsCustomType,
        ParticipantsCustomType,
        SatisfactionCustomType,
        SatisfactionDateCustomType,
        SlaCustomType,
        SprintCustomType
    };

    private JsmOptions Options => options.CurrentValue;

    private int PageSize => Math.Clamp(Options.PageSize, 1, 100);

    private int ServiceDeskPageSize => Math.Clamp(Options.ServiceDeskPageSize, 1, 50);

    public async Task<Rows> LoadAsync(
        JsmSource source,
        QueryRequest? query,
        string? site,
        string? instanceServiceDesks,
        string? instanceScope,
        CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(source);

        var scopes = new List<string>(2);
        if (AtlassianJql.ValidateScope(Options.JqlScope, "Jsm:JqlScope") is { } deploymentScope)
        {
            scopes.Add(deploymentScope);
        }

        if (AtlassianJql.ValidateScope(instanceScope, "the integration instance") is { } ownScope)
        {
            scopes.Add(ownScope);
        }

        var resolved = await client.ResolveSiteAsync(site, cancellationToken).ConfigureAwait(false);
        var context = new ReadContext(
            resolved,
            query,
            source,
            QueryFieldReferences.Of(query),
            scopes,
            SplitCsv(Options.ServiceDeskIds),
            SplitCsv(instanceServiceDesks),
            BuildClosedStatusSet(Options.ClosedStatuses));

        IReadOnlyList<Row> rows = source.Id switch
        {
            JsmSources.Tickets => await LoadTicketsAsync(context, cancellationToken).ConfigureAwait(false),
            JsmSources.TicketMetrics => await LoadTicketMetricsAsync(context, cancellationToken).ConfigureAwait(false),
            JsmSources.TicketComments => await LoadTicketCommentsAsync(context, cancellationToken).ConfigureAwait(false),
            JsmSources.TicketEvents => await LoadTicketEventsAsync(context, cancellationToken).ConfigureAwait(false),
            JsmSources.Organizations => await LoadOrganizationsAsync(context, cancellationToken).ConfigureAwait(false),
            JsmSources.Users => await LoadUsersAsync(context, cancellationToken).ConfigureAwait(false),
            JsmSources.Groups => await LoadGroupsAsync(context, cancellationToken).ConfigureAwait(false),
            JsmSources.GroupMemberships => await LoadGroupMembershipsAsync(context, cancellationToken).ConfigureAwait(false),
            JsmSources.RequestTypes => await LoadRequestTypesAsync(context, cancellationToken).ConfigureAwait(false),
            JsmSources.TicketSlas => await LoadTicketSlasAsync(context, cancellationToken).ConfigureAwait(false),
            JsmSources.TicketAttachments => await LoadTicketAttachmentsAsync(context, cancellationToken).ConfigureAwait(false),
            JsmSources.SatisfactionRatings => await LoadSatisfactionRatingsAsync(context, cancellationToken).ConfigureAwait(false),

            JsmSources.ServiceDesks => await LoadServiceDesksAsync(context, cancellationToken).ConfigureAwait(false),
            JsmSources.Queues => await LoadQueuesAsync(context, cancellationToken).ConfigureAwait(false),
            JsmSources.QueueTickets => await LoadQueueTicketsAsync(context, cancellationToken).ConfigureAwait(false),
            JsmSources.Statuses => await LoadStatusesAsync(context, cancellationToken).ConfigureAwait(false),
            JsmSources.CustomFields => await LoadCustomFieldsAsync(context, cancellationToken).ConfigureAwait(false),
            JsmSources.OrganizationUsers => await LoadOrganizationUsersAsync(context, cancellationToken).ConfigureAwait(false),
            JsmSources.TicketOrganizations => await LoadTicketOrganizationsAsync(context, cancellationToken).ConfigureAwait(false),
            JsmSources.TicketParticipants => await LoadTicketParticipantsAsync(context, cancellationToken).ConfigureAwait(false),

            _ => throw new ArgumentException($"Unknown Jira Service Management data source '{source.Id}'.")
        };

        return [.. rows.Select(row => JsmSources.Project(source, row))];
    }

    public async Task<IReadOnlyList<JsmCustomFieldDescriptor>> GetTicketCustomFieldsAsync(string? site, CancellationToken cancellationToken)
    {
        var resolved = await client.ResolveSiteAsync(site, cancellationToken).ConfigureAwait(false);
        var catalog = await ReadFieldCatalogAsync(resolved, cancellationToken).ConfigureAwait(false);

        return
        [
            .. ExposedCustomFields(catalog).Select(static field =>
                new JsmCustomFieldDescriptor(field.Id.ToLowerInvariant(), field.Name ?? field.Id, CustomFieldType(field), field.CustomType))
        ];
    }

    private sealed record ReadContext(
        JsmSite Site,
        QueryRequest? Query,
        JsmSource Source,
        QueryFieldReferences References,
        IReadOnlyList<string> Scopes,
        IReadOnlySet<string> DeploymentServiceDesks,
        IReadOnlySet<string> InstanceServiceDesks,
        IReadOnlySet<string> ClosedStatuses);

    internal sealed record JsmFieldInfo(
        string Id,
        string? Key,
        string? Name,
        bool Custom,
        string? SchemaType,
        string? ItemsType,
        string? CustomType,
        string? CustomId,
        bool? Searchable,
        bool? Navigable,
        bool? Orderable,
        IReadOnlyList<string> ClauseNames);

    internal sealed record ServiceDeskInfo(
        string ServiceDeskId,
        string ProjectId,
        string ProjectKey,
        string ProjectName,
        string? LeadAccountId,
        string? LeadName,
        string? Description,
        string? PortalUrl,
        bool Archived);

    private sealed record FieldCatalog(IReadOnlyList<JsmFieldInfo> Fields, DateTime FetchedAt)
    {
        public JsmFieldInfo? RequestTypeField { get; } = Fields.FirstOrDefault(static f =>
            string.Equals(f.CustomType, RequestTypeCustomType, StringComparison.Ordinal));

        public JsmFieldInfo? OrganizationsField { get; } = Fields.FirstOrDefault(static f =>
            string.Equals(f.CustomType, OrganizationsCustomType, StringComparison.Ordinal));

        public JsmFieldInfo? ParticipantsField { get; } = Fields.FirstOrDefault(static f =>
            string.Equals(f.CustomType, ParticipantsCustomType, StringComparison.Ordinal));

        public JsmFieldInfo? SatisfactionField { get; } = Fields.FirstOrDefault(static f =>
            string.Equals(f.CustomType, SatisfactionCustomType, StringComparison.Ordinal));

        public JsmFieldInfo? SatisfactionDateField { get; } = Fields.FirstOrDefault(static f =>
            string.Equals(f.CustomType, SatisfactionDateCustomType, StringComparison.Ordinal));

        public IReadOnlyList<JsmFieldInfo> SlaFields { get; } =
        [
            .. Fields.Where(static f => string.Equals(f.CustomType, SlaCustomType, StringComparison.Ordinal))
        ];

        public JsmFieldInfo? FindByIdOrName(string? idOrName)
        {
            if (string.IsNullOrWhiteSpace(idOrName))
            {
                return null;
            }

            var wanted = idOrName.Trim();
            return Fields.FirstOrDefault(f =>
                string.Equals(f.Id, wanted, StringComparison.OrdinalIgnoreCase)
                || string.Equals(f.Key, wanted, StringComparison.OrdinalIgnoreCase)
                || string.Equals(f.Name, wanted, StringComparison.OrdinalIgnoreCase));
        }
    }

    private Task<FieldCatalog> ReadFieldCatalogAsync(JsmSite site, CancellationToken cancellationToken) =>
        client.CachedAsync(site, "field-catalog", reference: true, async ct =>
        {
            var response = await client.GetAsync(site, "rest/api/3/field", null, reference: true, ct).ConfigureAwait(false);
            var fields = new List<JsmFieldInfo>();

            foreach (var field in response.Root.ValueKind == JsonValueKind.Array ? response.Root.EnumerateArray().ToList() : [])
            {
                if (AtlassianJson.String(field, "id") is not { } id)
                {
                    continue;
                }

                var schema = AtlassianJson.Object(field, "schema");
                fields.Add(new JsmFieldInfo(
                    id,
                    AtlassianJson.String(field, "key"),
                    AtlassianJson.String(field, "name"),
                    AtlassianJson.Boolean(field, "custom") ?? false,
                    AtlassianJson.String(schema, "type"),
                    AtlassianJson.String(schema, "items"),
                    AtlassianJson.String(schema, "custom"),
                    AtlassianJson.String(schema, "customId"),
                    AtlassianJson.Boolean(field, "searchable"),
                    AtlassianJson.Boolean(field, "navigable"),
                    AtlassianJson.Boolean(field, "orderable"),
                    [.. AtlassianJson.Array(field, "clauseNames").Select(AtlassianJson.Text).OfType<string>()]));
            }

            return new FieldCatalog(fields, response.FetchedAt);
        }, cancellationToken);

    private IEnumerable<JsmFieldInfo> ExposedCustomFields(FieldCatalog catalog) =>
        ExposedCustomFields(catalog.Fields, SplitCsv(Options.TicketCustomFields));

    internal static IEnumerable<JsmFieldInfo> ExposedCustomFields(IEnumerable<JsmFieldInfo> fields, IReadOnlySet<string> wanted)
    {
        var all = wanted.Contains("*");
        return fields.Where(field =>
            field.Custom
            && JsmSources.IsCustomFieldColumn(field.Id)
            && !InternalJsmCustomTypes.Contains(field.CustomType ?? string.Empty)
            && (all || wanted.Contains(field.Id) || (field.Name is { } name && wanted.Contains(name))));
    }

    internal static JsmFieldType CustomFieldType(JsmFieldInfo field) => field.SchemaType switch
    {
        "number" => JsmFieldType.Number,
        "date" or "datetime" => JsmFieldType.Date,
        _ => JsmFieldType.Text
    };

    internal static object? ReadCustomValue(JsmFieldInfo field, JsonElement? value)
    {
        if (value is not { } element || element.ValueKind is JsonValueKind.Null or JsonValueKind.Undefined)
        {
            return null;
        }

        switch (field.SchemaType)
        {
            case "number":
                return element.ValueKind == JsonValueKind.Number && element.TryGetDecimal(out var number) ? number : null;
            case "date":
                return AtlassianJson.ParseDate(AtlassianJson.Text(element));
            case "datetime":
                return AtlassianJson.ParseTimestamp(AtlassianJson.Text(element));
        }

        return element.ValueKind == JsonValueKind.Array
            ? AtlassianJson.Join(element.EnumerateArray().Select(ReadableText))
            : ReadableText(element);
    }

    internal static string? ReadableText(JsonElement element)
    {
        switch (element.ValueKind)
        {
            case JsonValueKind.Object:
                if (string.Equals(AtlassianJson.String(element, "type"), "doc", StringComparison.Ordinal))
                {
                    return AdfText.ToText(element);
                }

                if (AtlassianJson.String(element, "accountId") is { } accountId)
                {
                    return accountId;
                }

                if (AtlassianJson.String(element, "value") is { } optionValue)
                {
                    return AtlassianJson.Object(element, "child") is { } child && AtlassianJson.String(child, "value") is { } childValue
                        ? $"{optionValue} / {childValue}"
                        : optionValue;
                }

                return AtlassianJson.String(element, "name")
                    ?? AtlassianJson.String(element, "displayName")
                    ?? AtlassianJson.String(element, "key")
                    ?? AtlassianJson.String(element, "id");

            case JsonValueKind.Array:
                return AtlassianJson.Join(element.EnumerateArray().Select(ReadableText));

            default:
                return AtlassianJson.Text(element);
        }
    }

    private static Row Stamp(ReadContext context, Row row, DateTime? updatedAt, DateTime fetchedAt)
    {
        row[JsmSources.CloudIdField] = context.Site.Id;
        row[JsmSources.SiteUrlField] = context.Site.Url;
        row[JsmSources.SourceSystemField] = "jira_service_management";
        row[JsmSources.SourceUpdatedAtField] = updatedAt;
        row[JsmSources.SyncedAtField] = fetchedAt;
        return row;
    }

    private async Task<IReadOnlyList<TResult>> FanOutAsync<TItem, TResult>(
        IEnumerable<TItem> items,
        Func<TItem, Task<TResult>> call)
    {
        var list = items.ToList();
        if (list.Count == 0)
        {
            return [];
        }

        var results = new TResult[list.Count];
        using var gate = new SemaphoreSlim(Math.Clamp(Options.MaxParallelRequests, 1, 16));
        await Task.WhenAll(list.Select(async (item, index) =>
        {
            await gate.WaitAsync().ConfigureAwait(false);
            try
            {
                results[index] = await call(item).ConfigureAwait(false);
            }
            finally
            {
                gate.Release();
            }
        })).ConfigureAwait(false);

        return results;
    }

    private static List<string> Keys(QueryRequest? query, params string[] fieldNames)
    {
        var pushdown = QueryPushdownExtractor.Extract(query, null, fieldNames);
        return
        [
            .. fieldNames
                .SelectMany(pushdown.Values)
                .Where(static v => !string.IsNullOrWhiteSpace(v))
                .Select(static v => v.Trim())
                .Distinct(StringComparer.OrdinalIgnoreCase)
        ];
    }

    private static (DateOnly? From, DateOnly? To) Window(QueryRequest? query, string dateField)
    {
        var pushdown = QueryPushdownExtractor.Extract(query, dateField, []);
        return (pushdown.From, pushdown.To);
    }

    private static KeyValuePair<string, string> Param(string key, string value) => new(key, value);

    private static HashSet<string> SplitCsv(string? raw) =>
        string.IsNullOrWhiteSpace(raw)
            ? new HashSet<string>(StringComparer.OrdinalIgnoreCase)
            : raw.Split([',', ';', '\n'], StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries)
                .ToHashSet(StringComparer.OrdinalIgnoreCase);

    internal static HashSet<string> BuildClosedStatusSet(string? raw)
    {
        var set = SplitCsv(raw);
        if (set.Count == 0)
        {
            set.Add("closed");
            set.Add("canceled");
            set.Add("cancelled");
            set.Add("declined");
        }

        return set;
    }

    private static string? CleanClauseName(JsmFieldInfo field)
    {
        if (field.CustomId is { } customId && customId.All(char.IsAsciiDigit))
        {
            return $"cf[{customId}]";
        }

        return field.ClauseNames.FirstOrDefault(static c => c.StartsWith("cf[", StringComparison.OrdinalIgnoreCase))
            ?? (field.Name is { } name ? AtlassianJql.Quote(name) : null);
    }
}
