using Intera.Common.Infrastructure.Atlassian;
using Intera.Common.Infrastructure.Query;
using Intera.JiraServiceManagement.Api.Clients;
using Intera.JiraServiceManagement.Api.Models;
using System.Globalization;
using System.Text.Json;

namespace Intera.JiraServiceManagement.Api.Services;

using Row = Dictionary<string, object?>;

public sealed partial class JsmDataService
{
    private const int MaxSingleTicketSearches = 50;

    private static readonly string[] BaseTicketFields =
    [
        "summary", "issuetype", "project", "status", "priority", "resolution",
        "assignee", "reporter", "created", "updated", "duedate", "resolutiondate",
        "statuscategorychangedate", "labels"
    ];

    private sealed record DateMapping(string Field, string JqlField, bool Upper);

    private sealed record TicketReadSpec(
        IReadOnlyList<DateMapping> Dates,
        string[] TicketIdFields,
        string[] TicketKeyFields,
        string[] ServiceDeskFields,
        IReadOnlyList<string>? ExtraClauses = null);

    private sealed record TicketSearch(
        IReadOnlyList<JsonElement> Issues,
        IReadOnlyDictionary<string, ServiceDeskInfo> DeskByProjectId,
        DateTime FetchedAt,
        string Jql);

    internal sealed record TicketRef(string Id, string? Key, string? ServiceDeskId, string? ProjectId, string? ProjectKey);

    private static readonly string[] DefaultTicketIdFields = ["ticket_id"];
    private static readonly string[] DefaultTicketKeyFields = ["ticket_number"];
    private static readonly string[] DefaultServiceDeskFields = ["service_desk_id", "project_id", "project_key"];

    private static readonly TicketReadSpec TicketsSpec = new(
        [
            new("created_at", "created", Upper: true),
            new("updated_at", "updated", Upper: true),
            new("solved_at", "updated", Upper: false),
            new("closed_at", "updated", Upper: false),
            new("due_at", "due", Upper: true),
            new(JsmSources.SourceUpdatedAtField, "updated", Upper: true)
        ],
        DefaultTicketIdFields, DefaultTicketKeyFields, DefaultServiceDeskFields);

    private static readonly TicketReadSpec MetricsSpec = new(
        [
            new("created_at", "created", Upper: true),
            new("updated_at", "updated", Upper: true),
            new("solved_at", "updated", Upper: false),
            new(JsmSources.SourceUpdatedAtField, "updated", Upper: true)
        ],
        DefaultTicketIdFields, DefaultTicketKeyFields, DefaultServiceDeskFields);

    private static readonly TicketReadSpec SubresourceUpdatedSpec = new(
        [
            new("created_at", "updated", Upper: false),
            new("updated_at", "updated", Upper: false),
            new(JsmSources.SourceUpdatedAtField, "updated", Upper: false)
        ],
        DefaultTicketIdFields, DefaultTicketKeyFields, DefaultServiceDeskFields);

    private static readonly TicketReadSpec SlaSpec = new(
        [
            new("started_at", "updated", Upper: false),
            new("completed_at", "updated", Upper: false),
            new(JsmSources.SourceUpdatedAtField, "updated", Upper: false)
        ],
        DefaultTicketIdFields, DefaultTicketKeyFields, DefaultServiceDeskFields);

    // ---- Shared JQL search for service desk requests --------------------------------------------------------

    private async Task<(JqlIssueQuery? Plan, IReadOnlyDictionary<string, ServiceDeskInfo> DeskByProjectId)> PlanTicketSearchAsync(
        ReadContext context,
        TicketReadSpec spec,
        bool nameTickets,
        CancellationToken cancellationToken)
    {
        var query = context.Query;
        var pushdown = QueryPushdownExtractor.Extract(
            query,
            null,
            [.. spec.TicketIdFields, .. spec.TicketKeyFields, .. spec.ServiceDeskFields]);

        var keyValues = spec.TicketKeyFields.SelectMany(pushdown.Values).ToList();
        var idValues = spec.TicketIdFields.SelectMany(pushdown.Values).ToList();
        var keys = keyValues.Where(AtlassianJql.IsIssueKey).Select(static k => k.ToUpperInvariant()).Distinct(StringComparer.Ordinal).ToList();
        var ids = idValues.Where(AtlassianJql.IsNumericId).Distinct(StringComparer.Ordinal).ToList();

        if ((keyValues.Count > 0 && keys.Count == 0) || (idValues.Count > 0 && ids.Count == 0))
        {
            return (null, new Dictionary<string, ServiceDeskInfo>());
        }

        var deskFilterValues = spec.ServiceDeskFields.SelectMany(pushdown.Values).ToList();
        if (!nameTickets)
        {
            deskFilterValues.AddRange(keys.Select(AtlassianJql.ProjectKeyOf).OfType<string>());
            keys = [];
            ids = [];
        }

        var (desks, narrowed, _) = await ResolveServiceDesksAsync(context, deskFilterValues, cancellationToken).ConfigureAwait(false);
        var deskByProjectId = desks.ToDictionary(static d => d.ProjectId, StringComparer.OrdinalIgnoreCase);
        if (narrowed && desks.Count == 0)
        {
            return (null, deskByProjectId);
        }

        var bounds = new List<JqlDateBound>();
        foreach (var mapping in spec.Dates)
        {
            var (from, to) = Window(query, mapping.Field);
            to = mapping.Upper ? to : null;
            if (from is not null || to is not null)
            {
                bounds.Add(new JqlDateBound(mapping.JqlField, from, to));
            }
        }

        var extra = new List<string> { "projectType = \"service_desk\"" };
        if (spec.ExtraClauses is { Count: > 0 })
        {
            extra.AddRange(spec.ExtraClauses);
        }

        var plan = new JqlIssueQuery(
            context.Scopes,
            narrowed ? [.. desks.Select(static d => d.ProjectId)] : [],
            keys,
            ids,
            bounds,
            extra);

        return (plan, deskByProjectId);
    }

    private async Task<TicketSearch> SearchTicketsAsync(
        ReadContext context,
        TicketReadSpec spec,
        IReadOnlyList<string> fields,
        IReadOnlyList<string>? properties,
        CancellationToken cancellationToken)
    {
        var (plan, deskByProjectId) = await PlanTicketSearchAsync(context, spec, nameTickets: true, cancellationToken).ConfigureAwait(false);
        if (plan is null)
        {
            return new TicketSearch([], deskByProjectId, DateTime.UtcNow, string.Empty);
        }

        var jql = AtlassianJql.Build(plan);
        try
        {
            var found = await client.SearchIssuesAsync(context.Site, jql, fields, properties, cancellationToken).ConfigureAwait(false);
            return new TicketSearch(found.Items, deskByProjectId, found.FetchedAt, jql);
        }
        catch (AtlassianRequestException exception) when ((plan.IssueKeys.Count > 0 || plan.IssueIds.Count > 0)
            && exception.Message.Contains("does not exist", StringComparison.OrdinalIgnoreCase))
        {
            var singles = plan.IssueKeys.Select(key => plan with { IssueKeys = [key], IssueIds = [] })
                .Concat(plan.IssueIds.Select(id => plan with { IssueKeys = [], IssueIds = [id] }))
                .ToList();

            if (singles.Count <= MaxSingleTicketSearches)
            {
                var perTicket = await FanOutAsync(singles, async single =>
                {
                    try
                    {
                        return await client.SearchIssuesAsync(context.Site, AtlassianJql.Build(single), fields, properties, cancellationToken).ConfigureAwait(false);
                    }
                    catch (AtlassianRequestException ex) when (ex.Message.Contains("does not exist", StringComparison.OrdinalIgnoreCase))
                    {
                        return new JsmCollection([], DateTime.UtcNow);
                    }
                }).ConfigureAwait(false);

                var items = perTicket
                    .SelectMany(static c => c.Items)
                    .DistinctBy(static i => AtlassianJson.String(i, "id"))
                    .ToList();
                var fetchedAt = perTicket.Count > 0 ? perTicket.Min(static c => c.FetchedAt) : DateTime.UtcNow;
                return new TicketSearch(items, deskByProjectId, fetchedAt, jql);
            }

            var (fallbackPlan, _) = await PlanTicketSearchAsync(context, spec, nameTickets: false, cancellationToken).ConfigureAwait(false);
            if (fallbackPlan is null)
            {
                return new TicketSearch([], deskByProjectId, DateTime.UtcNow, string.Empty);
            }

            var fallbackJql = AtlassianJql.Build(fallbackPlan);
            var fallbackFound = await client.SearchIssuesAsync(context.Site, fallbackJql, fields, properties, cancellationToken).ConfigureAwait(false);
            return new TicketSearch(fallbackFound.Items, deskByProjectId, fallbackFound.FetchedAt, fallbackJql);
        }
    }

    // ---- Tickets (`jsm_tickets` -> `css.tickets`) -----------------------------------------------------------

    private async Task<List<Row>> LoadTicketsAsync(ReadContext context, CancellationToken cancellationToken)
    {
        var catalog = await ReadFieldCatalogAsync(context.Site, cancellationToken).ConfigureAwait(false);
        var groupField = catalog.FindByIdOrName(Options.GroupField);
        var extRefField = catalog.FindByIdOrName(Options.ExternalReferenceField);
        var firstResponseSlaFields = catalog.SlaFields.Where(static f => IsFirstResponseSlaName(f.Name)).ToList();

        var exposed = ResolveRequestedCustomFields(context, catalog);

        var requestedFields = new HashSet<string>(BaseTicketFields, StringComparer.Ordinal);
        if (context.References.Needs("description"))
        {
            requestedFields.Add("description");
        }

        if (catalog.RequestTypeField is { } rtf)
        {
            requestedFields.Add(rtf.Id);
        }

        if (catalog.OrganizationsField is { } orgf)
        {
            requestedFields.Add(orgf.Id);
        }

        if (groupField is not null)
        {
            requestedFields.Add(groupField.Id);
        }

        if (extRefField is not null)
        {
            requestedFields.Add(extRefField.Id);
        }

        foreach (var slaField in firstResponseSlaFields)
        {
            requestedFields.Add(slaField.Id);
        }

        var needsFirstResponse = context.References.Needs("first_response_at");
        if (needsFirstResponse)
        {
            requestedFields.Add("comment");
        }

        foreach (var cf in exposed.Values)
        {
            requestedFields.Add(cf.Id);
        }

        IReadOnlyList<string>? properties = context.References.Needs("raw_channel") || context.References.Needs("css_channel")
            ? [ChannelPropertyKey]
            : null;

        var search = await SearchTicketsAsync(context, TicketsSpec, [.. requestedFields], properties, cancellationToken).ConfigureAwait(false);
        if (search.Issues.Count == 0)
        {
            return [];
        }

        // Group name -> groupId dictionary only when a configured GroupField is present and may return group names.
        Dictionary<string, string>? groupIdByName = null;
        if (groupField is not null && (context.References.Needs("group_id") || context.References.Needs("group_name")))
        {
            var groups = await ReadGroupsAsync(context.Site, cancellationToken).ConfigureAwait(false);
            groupIdByName = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
            foreach (var g in groups.Items)
            {
                if (AtlassianJson.String(g, "groupId") is { } gid && AtlassianJson.String(g, "name") is { } gname)
                {
                    groupIdByName.TryAdd(gname, gid);
                }
            }
        }

        // Lazy status-changelog sideload when `closed_at` or `solved_at` may be needed by the query.
        Dictionary<string, (DateTime? SolvedAt, DateTime? ClosedAt)>? statusTransitions = null;
        var needsClosedAt = context.References.Needs("closed_at");
        var needsSolvedAt = context.References.Needs("solved_at");
        if (needsClosedAt || needsSolvedAt)
        {
            var needChangelogIds = new List<string>();
            foreach (var issue in search.Issues)
            {
                var id = AtlassianJson.String(issue, "id");
                if (id is null)
                {
                    continue;
                }

                var f = AtlassianJson.Object(issue, "fields");
                var stObj = AtlassianJson.Object(f, "status");
                var stName = AtlassianJson.String(stObj, "name");
                var stCatKey = AtlassianJson.String(AtlassianJson.Object(stObj, "statusCategory"), "key");
                var cssSt = NormalizeStatus(stName, stCatKey, context.ClosedStatuses);
                var hasResDate = AtlassianJson.Timestamp(f, "resolutiondate") is not null;

                if ((needsClosedAt && cssSt == "closed")
                    || (needsSolvedAt && !hasResDate && cssSt is "solved" or "closed"))
                {
                    needChangelogIds.Add(id);
                }
            }

            if (needChangelogIds.Count > 0)
            {
                var changelogsTask = ReadChangelogsAsync(context.Site, needChangelogIds, ["status"], cancellationToken);
                var statusesTask = ReadStatusCatalogAsync(context.Site, cancellationToken);
                await Task.WhenAll(changelogsTask, statusesTask).ConfigureAwait(false);
                statusTransitions = ComputeStatusSolvedAndClosedTimestamps(
                    (await changelogsTask.ConfigureAwait(false)).ByIssueId,
                    await statusesTask.ConfigureAwait(false),
                    context.ClosedStatuses);
            }
        }

        var rows = new List<Row>(search.Issues.Count);
        foreach (var issue in search.Issues)
        {
            var id = AtlassianJson.String(issue, "id");
            var key = AtlassianJson.String(issue, "key");
            var f = AtlassianJson.Object(issue, "fields");
            var project = AtlassianJson.Object(f, "project");
            var projectId = AtlassianJson.String(project, "id");
            var projectKey = AtlassianJson.String(project, "key");

            var status = AtlassianJson.Object(f, "status");
            var statusName = AtlassianJson.String(status, "name");
            var statusCategoryKey = AtlassianJson.String(AtlassianJson.Object(status, "statusCategory"), "key");
            var cssStatus = NormalizeStatus(statusName, statusCategoryKey, context.ClosedStatuses);

            var priority = AtlassianJson.Object(f, "priority");
            var priorityName = AtlassianJson.String(priority, "name");
            var issueType = AtlassianJson.Object(f, "issuetype");

            var reporter = AtlassianJson.Object(f, "reporter");
            var requesterId = AtlassianJson.String(reporter, "accountId");
            var assignee = AtlassianJson.Object(f, "assignee");

            var createdAt = AtlassianJson.Timestamp(f, "created");
            var updatedAt = AtlassianJson.Timestamp(f, "updated");
            var resolutionDate = AtlassianJson.Timestamp(f, "resolutiondate");
            var statusCategoryChangedAt = AtlassianJson.Timestamp(f, "statuscategorychangedate");
            var dueAt = AtlassianJson.Date(f, "duedate");

            var (requestTypeId, requestTypeName, vpDeskId, portalUrl) = ExtractRequestType(f, catalog.RequestTypeField);
            var serviceDeskId = vpDeskId
                ?? (projectId is not null && search.DeskByProjectId.TryGetValue(projectId, out var sdInfo) ? sdInfo.ServiceDeskId : null);

            var orgs = ExtractOrganizations(f, catalog.OrganizationsField);
            var primaryOrgId = orgs.Count > 0 ? orgs[0].Id : null;
            var orgIdsJoined = AtlassianJson.Join(orgs.Select(static o => o.Id));

            var (groupId, groupName) = ExtractResponsibleGroup(f, groupField, groupIdByName);
            var extReference = extRefField is not null && f is { } fieldsEl
                ? AtlassianJson.Property(fieldsEl, extRefField.Id) is { } extProp ? ReadableText(extProp) : null
                : null;

            var rawChannel = ExtractIssueChannel(issue);
            var firstResponseAt = ExtractFirstResponseAt(f, firstResponseSlaFields, requesterId, needsFirstResponse);

            DateTime? solvedAt = resolutionDate;
            DateTime? closedAt = null;
            if (id is not null && statusTransitions is not null && statusTransitions.TryGetValue(id, out var transitions))
            {
                solvedAt ??= transitions.SolvedAt;
                if (cssStatus == "closed")
                {
                    closedAt = transitions.ClosedAt;
                }
            }

            if (cssStatus == "closed" && closedAt is null && needsClosedAt)
            {
                closedAt = statusCategoryChangedAt ?? resolutionDate;
            }

            var row = new Row
            {
                ["ticket_id"] = id,
                ["ticket_number"] = key,
                ["service_desk_id"] = serviceDeskId,
                ["project_id"] = projectId,
                ["project_key"] = projectKey,
                ["subject"] = AtlassianJson.String(f, "summary"),
                ["description"] = AdfText.ToText(AtlassianJson.Property(f, "description")),
                ["status_id"] = AtlassianJson.String(status, "id"),
                ["status_name"] = statusName,
                ["css_status"] = cssStatus,
                ["status_category_key"] = statusCategoryKey,
                ["priority_id"] = AtlassianJson.String(priority, "id"),
                ["priority_name"] = priorityName,
                ["css_priority"] = NormalizePriority(priorityName),
                ["issue_type_id"] = AtlassianJson.String(issueType, "id"),
                ["issue_type_name"] = AtlassianJson.String(issueType, "name"),
                ["request_type_id"] = requestTypeId,
                ["request_type_name"] = requestTypeName,
                ["raw_channel"] = rawChannel,
                ["css_channel"] = NormalizeChannel(rawChannel),
                ["organization_id"] = primaryOrgId,
                ["organization_ids"] = orgIdsJoined,
                ["requester_id"] = requesterId,
                ["requester_name"] = AtlassianJson.String(reporter, "displayName"),
                ["assignee_id"] = AtlassianJson.String(assignee, "accountId"),
                ["assignee_name"] = AtlassianJson.String(assignee, "displayName"),
                ["group_id"] = groupId,
                ["group_name"] = groupName,
                ["created_at"] = createdAt,
                ["updated_at"] = updatedAt,
                ["first_response_at"] = firstResponseAt,
                ["solved_at"] = solvedAt,
                ["closed_at"] = closedAt,
                ["due_at"] = dueAt,
                ["tags"] = AtlassianJson.Join(AtlassianJson.Array(f, "labels").Select(AtlassianJson.Text)),
                ["external_reference"] = extReference,
                ["ticket_url"] = key is null ? null : $"{context.Site.Url}/browse/{key}",
                ["portal_url"] = portalUrl
            };

            if (f is { } fieldsObj)
            {
                foreach (var cf in exposed.Values)
                {
                    if (AtlassianJson.Property(fieldsObj, cf.Id) is { } cfValue)
                    {
                        row[cf.Id.ToLowerInvariant()] = ReadCustomValue(cf, cfValue);
                    }
                }
            }

            rows.Add(Stamp(context, row, updatedAt, search.FetchedAt));
        }

        return rows;
    }

    private Dictionary<string, JsmFieldInfo> ResolveRequestedCustomFields(ReadContext context, FieldCatalog catalog)
    {
        var result = context.References.IsPassthrough
            ? ExposedCustomFields(catalog).ToDictionary(static f => f.Id.ToLowerInvariant(), StringComparer.OrdinalIgnoreCase)
            : new Dictionary<string, JsmFieldInfo>(StringComparer.OrdinalIgnoreCase);

        foreach (var fieldName in context.References.Fields.Where(JsmSources.IsCustomFieldColumn))
        {
            if (catalog.FindByIdOrName(fieldName) is { } found)
            {
                result[found.Id.ToLowerInvariant()] = found;
            }
        }

        return result;
    }

    internal static (string? RequestTypeId, string? RequestTypeName, string? ServiceDeskId, string? PortalUrl) ExtractRequestType(
        JsonElement? fields,
        JsmFieldInfo? requestTypeField)
    {
        if (fields is not { } f || requestTypeField is null || AtlassianJson.Property(f, requestTypeField.Id) is not { } raw)
        {
            return (null, null, null, null);
        }

        if (raw.ValueKind != JsonValueKind.Object)
        {
            return (null, null, null, null);
        }

        var nested = AtlassianJson.Object(raw, "requestType");
        var id = AtlassianJson.String(nested, "id") ?? AtlassianJson.String(raw, "requestTypeId") ?? AtlassianJson.String(raw, "id");
        var name = AtlassianJson.String(nested, "name") ?? AtlassianJson.String(raw, "name");
        var sdId = AtlassianJson.String(nested, "serviceDeskId") ?? AtlassianJson.String(raw, "serviceDeskId");
        var portalUrl = AtlassianJson.String(AtlassianJson.Object(raw, "_links"), "web") ?? AtlassianJson.String(raw, "helpCenterUrl");
        return (id, name, sdId, portalUrl);
    }

    internal static List<(string Id, string? Name)> ExtractOrganizations(JsonElement? fields, JsmFieldInfo? organizationsField)
    {
        var list = new List<(string Id, string? Name)>();
        if (fields is not { } f || organizationsField is null || AtlassianJson.Property(f, organizationsField.Id) is not { } raw)
        {
            return list;
        }

        IEnumerable<JsonElement> items = raw.ValueKind == JsonValueKind.Array ? raw.EnumerateArray() : [raw];
        foreach (var item in items)
        {
            if (item.ValueKind == JsonValueKind.Object && AtlassianJson.String(item, "id") is { } id)
            {
                list.Add((id, AtlassianJson.String(item, "name")));
            }
            else if (AtlassianJson.Text(item) is { } textId)
            {
                list.Add((textId, null));
            }
        }

        return list;
    }

    internal static (string? GroupId, string? GroupName) ExtractResponsibleGroup(
        JsonElement? fields,
        JsmFieldInfo? groupField,
        IReadOnlyDictionary<string, string>? groupIdByName)
    {
        if (fields is not { } f || groupField is null || AtlassianJson.Property(f, groupField.Id) is not { } raw)
        {
            return (null, null);
        }

        var target = raw.ValueKind == JsonValueKind.Array
            ? raw.EnumerateArray().FirstOrDefault()
            : raw;
        if (target.ValueKind is JsonValueKind.Undefined or JsonValueKind.Null)
        {
            return (null, null);
        }

        if (target.ValueKind == JsonValueKind.Object)
        {
            var gid = AtlassianJson.String(target, "groupId") ?? AtlassianJson.String(target, "id");
            var gname = AtlassianJson.String(target, "name") ?? AtlassianJson.String(target, "value");
            if (gid is null && gname is not null && groupIdByName is not null && groupIdByName.TryGetValue(gname, out var resolved))
            {
                gid = resolved;
            }

            return (gid ?? gname, gname);
        }

        var scalar = AtlassianJson.Text(target);
        if (scalar is null)
        {
            return (null, null);
        }

        if (groupIdByName is not null && groupIdByName.TryGetValue(scalar, out var mappedId))
        {
            return (mappedId, scalar);
        }

        return (scalar, scalar);
    }

    internal static string? ExtractIssueChannel(JsonElement issue)
    {
        if (AtlassianJson.Object(issue, "properties") is not { } props
            || AtlassianJson.Property(props, ChannelPropertyKey) is not { } channelProp)
        {
            return null;
        }

        if (channelProp.ValueKind == JsonValueKind.Object)
        {
            return AtlassianJson.String(channelProp, "value") ?? AtlassianJson.String(channelProp, "channel");
        }

        return AtlassianJson.Text(channelProp);
    }

    private static DateTime? ExtractFirstResponseAt(
        JsonElement? fields,
        IReadOnlyList<JsmFieldInfo> firstResponseSlaFields,
        string? requesterId,
        bool checkCommentsFallback)
    {
        if (fields is not { } f)
        {
            return null;
        }

        DateTime? earliestSlaStop = null;
        foreach (var slaField in firstResponseSlaFields)
        {
            if (AtlassianJson.Object(f, slaField.Id) is not { } slaObj)
            {
                continue;
            }

            foreach (var cycle in AtlassianJson.Array(slaObj, "completedCycles"))
            {
                var stop = AtlassianJson.Timestamp(cycle, "stopTime") ?? AtlassianJson.Timestamp(cycle, "stopDate");
                if (stop is { } moment && (earliestSlaStop is null || moment < earliestSlaStop))
                {
                    earliestSlaStop = moment;
                }
            }
        }

        if (earliestSlaStop is not null || !checkCommentsFallback)
        {
            return earliestSlaStop;
        }

        // Fallback when first-response SLA is not configured: earliest public reply by someone other than requester.
        var commentContainer = AtlassianJson.Object(f, "comment");
        DateTime? earliestReply = null;
        foreach (var c in AtlassianJson.Array(commentContainer, "comments"))
        {
            var isPublic = AtlassianJson.Boolean(c, "jsdPublic") ?? AtlassianJson.Boolean(c, "public") ?? true;
            if (!isPublic)
            {
                continue;
            }

            var authorId = AtlassianJson.String(AtlassianJson.Object(c, "author"), "accountId");
            if (requesterId is not null && string.Equals(authorId, requesterId, StringComparison.Ordinal))
            {
                continue;
            }

            if (AtlassianJson.Timestamp(c, "created") is { } created && (earliestReply is null || created < earliestReply))
            {
                earliestReply = created;
            }
        }

        return earliestReply;
    }

    // ---- Ticket Organizations & Ticket Participants ---------------------------------------------------------

    private async Task<List<Row>> LoadTicketOrganizationsAsync(ReadContext context, CancellationToken cancellationToken)
    {
        var catalog = await ReadFieldCatalogAsync(context.Site, cancellationToken).ConfigureAwait(false);
        if (catalog.OrganizationsField is not { } orgField)
        {
            return [];
        }

        var fields = new List<string> { "project", "updated", orgField.Id };
        if (catalog.RequestTypeField is { } rtf)
        {
            fields.Add(rtf.Id);
        }

        var search = await SearchTicketsAsync(context, SubresourceUpdatedSpec, fields, null, cancellationToken).ConfigureAwait(false);
        var rows = new List<Row>();

        foreach (var issue in search.Issues)
        {
            var ticketId = AtlassianJson.String(issue, "id");
            if (ticketId is null)
            {
                continue;
            }

            var ticketKey = AtlassianJson.String(issue, "key");
            var f = AtlassianJson.Object(issue, "fields");
            var updatedAt = AtlassianJson.Timestamp(f, "updated");
            var projectId = AtlassianJson.String(AtlassianJson.Object(f, "project"), "id");
            var (_, _, vpDeskId, _) = ExtractRequestType(f, catalog.RequestTypeField);
            var sdId = vpDeskId ?? (projectId is not null && search.DeskByProjectId.TryGetValue(projectId, out var sd) ? sd.ServiceDeskId : null);

            foreach (var org in ExtractOrganizations(f, orgField))
            {
                rows.Add(Stamp(context, new Row
                {
                    ["ticket_organization_id"] = $"{ticketId}:{org.Id}",
                    ["ticket_id"] = ticketId,
                    ["ticket_number"] = ticketKey,
                    ["service_desk_id"] = sdId,
                    ["organization_id"] = org.Id,
                    ["organization_name"] = org.Name
                }, updatedAt, search.FetchedAt));
            }
        }

        return rows;
    }

    private async Task<List<Row>> LoadTicketParticipantsAsync(ReadContext context, CancellationToken cancellationToken)
    {
        var catalog = await ReadFieldCatalogAsync(context.Site, cancellationToken).ConfigureAwait(false);
        if (catalog.ParticipantsField is not { } partField)
        {
            return [];
        }

        var fields = new List<string> { "project", "updated", partField.Id };
        if (catalog.RequestTypeField is { } rtf)
        {
            fields.Add(rtf.Id);
        }

        var search = await SearchTicketsAsync(context, SubresourceUpdatedSpec, fields, null, cancellationToken).ConfigureAwait(false);
        var rows = new List<Row>();

        foreach (var issue in search.Issues)
        {
            var ticketId = AtlassianJson.String(issue, "id");
            if (ticketId is null)
            {
                continue;
            }

            var ticketKey = AtlassianJson.String(issue, "key");
            var f = AtlassianJson.Object(issue, "fields");
            var updatedAt = AtlassianJson.Timestamp(f, "updated");
            var projectId = AtlassianJson.String(AtlassianJson.Object(f, "project"), "id");
            var (_, _, vpDeskId, _) = ExtractRequestType(f, catalog.RequestTypeField);
            var sdId = vpDeskId ?? (projectId is not null && search.DeskByProjectId.TryGetValue(projectId, out var sd) ? sd.ServiceDeskId : null);

            foreach (var participant in AtlassianJson.Array(f, partField.Id))
            {
                var accountId = AtlassianJson.String(participant, "accountId");
                if (accountId is null)
                {
                    continue;
                }

                rows.Add(Stamp(context, new Row
                {
                    ["ticket_participant_id"] = $"{ticketId}:{accountId}",
                    ["ticket_id"] = ticketId,
                    ["ticket_number"] = ticketKey,
                    ["service_desk_id"] = sdId,
                    ["user_id"] = accountId,
                    ["user_name"] = AtlassianJson.String(participant, "displayName"),
                    ["email"] = AtlassianJson.String(participant, "emailAddress"),
                    ["is_active"] = AtlassianJson.Boolean(participant, "active")
                }, updatedAt, search.FetchedAt));
            }
        }

        return rows;
    }

    // ---- Queues & Queue Tickets -----------------------------------------------------------------------------

    private async Task<List<(ServiceDeskInfo Desk, string QueueId, string RawQueueId, string? QueueName, JsonElement Queue, DateTime FetchedAt)>> ReadQueuesInScopeAsync(
        ReadContext context,
        CancellationToken cancellationToken)
    {
        var deskFilter = Keys(context.Query, "service_desk_id", "project_key");
        var wantedQueueIds = Keys(context.Query, "queue_id", "raw_queue_id").ToHashSet(StringComparer.OrdinalIgnoreCase);

        // If queue_id values are composite `{serviceDeskId}:{rawQueueId}`, extract their serviceDeskIds to narrow the desk scan.
        if (deskFilter.Count == 0 && wantedQueueIds.Count > 0 && wantedQueueIds.All(static q => q.Contains(':', StringComparison.Ordinal)))
        {
            deskFilter = [.. wantedQueueIds.Select(static q => q[..q.IndexOf(':')]).Distinct(StringComparer.OrdinalIgnoreCase)];
        }

        var (desks, _, _) = await ResolveServiceDesksAsync(context, deskFilter, cancellationToken).ConfigureAwait(false);
        if (desks.Count == 0)
        {
            return [];
        }

        var perDesk = await FanOutAsync(desks, async sd =>
        {
            var col = await client.TryGetServiceDeskPagedAsync(
                context.Site,
                $"rest/servicedeskapi/servicedesk/{Uri.EscapeDataString(sd.ServiceDeskId)}/queue",
                [Param("includeCount", "true")],
                ServiceDeskPageSize,
                reference: false,
                cancellationToken).ConfigureAwait(false);
            return (Desk: sd, Queues: col);
        }).ConfigureAwait(false);

        var list = new List<(ServiceDeskInfo, string, string, string?, JsonElement, DateTime)>();
        foreach (var (desk, queues) in perDesk)
        {
            foreach (var q in queues.Items)
            {
                var rawId = AtlassianJson.String(q, "id");
                if (rawId is null)
                {
                    continue;
                }

                var compositeId = $"{desk.ServiceDeskId}:{rawId}";
                if (wantedQueueIds.Count > 0 && !wantedQueueIds.Contains(compositeId) && !wantedQueueIds.Contains(rawId))
                {
                    continue;
                }

                list.Add((desk, compositeId, rawId, AtlassianJson.String(q, "name"), q, queues.FetchedAt));
            }
        }

        return list;
    }

    private async Task<List<Row>> LoadQueuesAsync(ReadContext context, CancellationToken cancellationToken)
    {
        var queues = await ReadQueuesInScopeAsync(context, cancellationToken).ConfigureAwait(false);
        if (queues.Count == 0)
        {
            return [];
        }

        decimal?[]? scopedCounts = null;
        if (context.Scopes.Count > 0)
        {
            scopedCounts = new decimal?[queues.Count];
            if (context.References.Needs("issue_count"))
            {
                if (queues.Count > Options.MaxFanoutTickets)
                {
                    throw new AtlassianRequestException(
                        $"Reading scoped queue issue_count across {queues.Count} queues exceeds Jsm:MaxFanoutTickets ({Options.MaxFanoutTickets}); filter by service_desk_id or queue_id.");
                }

                var allowedTicketIds = await ReadScopedQueueTicketIdsAsync(context, queues.Select(static q => q.Desk).ToList(), cancellationToken)
                    .ConfigureAwait(false);
                if (allowedTicketIds.Count == 0)
                {
                    Array.Fill(scopedCounts, 0m);
                }
                else
                {
                    var perQueue = await FanOutAsync(queues, q => client.TryGetServiceDeskPagedAsync(
                        context.Site,
                        $"rest/servicedeskapi/servicedesk/{Uri.EscapeDataString(q.Desk.ServiceDeskId)}/queue/{Uri.EscapeDataString(q.RawQueueId)}/issue",
                        null,
                        ServiceDeskPageSize,
                        reference: false,
                        cancellationToken)).ConfigureAwait(false);

                    for (var i = 0; i < queues.Count; i++)
                    {
                        scopedCounts[i] = (decimal)perQueue[i].Items.Count(
                            issue => AtlassianJson.String(issue, "id") is { } id && allowedTicketIds.Contains(id));
                    }
                }
            }
        }

        return
        [
            .. queues.Select((item, index) => Stamp(context, new Row
            {
                ["queue_id"] = item.QueueId,
                ["raw_queue_id"] = item.RawQueueId,
                ["service_desk_id"] = item.Desk.ServiceDeskId,
                ["project_key"] = item.Desk.ProjectKey,
                ["queue_name"] = item.QueueName,
                ["jql"] = AtlassianJson.String(item.Queue, "jql"),
                ["fields"] = AtlassianJson.Join(AtlassianJson.Array(item.Queue, "fields").Select(AtlassianJson.Text)),
                ["issue_count"] = scopedCounts is not null ? scopedCounts[index] : AtlassianJson.Decimal(item.Queue, "issueCount")
            }, null, item.FetchedAt))
        ];
    }

    private async Task<List<Row>> LoadQueueTicketsAsync(ReadContext context, CancellationToken cancellationToken)
    {
        var queues = await ReadQueuesInScopeAsync(context, cancellationToken).ConfigureAwait(false);
        if (queues.Count == 0)
        {
            return [];
        }

        if (queues.Count > Options.MaxFanoutTickets)
        {
            throw new AtlassianRequestException(
                $"Reading queue_tickets across {queues.Count} queues exceeds Jsm:MaxFanoutTickets ({Options.MaxFanoutTickets}); filter by service_desk_id or queue_id.");
        }

        HashSet<string>? allowedTicketIds = null;
        if (context.Scopes.Count > 0)
        {
            allowedTicketIds = await ReadScopedQueueTicketIdsAsync(context, queues.Select(static q => q.Desk).ToList(), cancellationToken)
                .ConfigureAwait(false);
            if (allowedTicketIds.Count == 0)
            {
                return [];
            }
        }

        var perQueue = await FanOutAsync(queues, q => client.TryGetServiceDeskPagedAsync(
            context.Site,
            $"rest/servicedeskapi/servicedesk/{Uri.EscapeDataString(q.Desk.ServiceDeskId)}/queue/{Uri.EscapeDataString(q.RawQueueId)}/issue",
            null,
            ServiceDeskPageSize,
            reference: false,
            cancellationToken)).ConfigureAwait(false);

        var rows = new List<Row>();
        for (var i = 0; i < queues.Count; i++)
        {
            var q = queues[i];
            var issues = perQueue[i];
            foreach (var issue in issues.Items)
            {
                var ticketId = AtlassianJson.String(issue, "id");
                if (ticketId is null || (allowedTicketIds is not null && !allowedTicketIds.Contains(ticketId)))
                {
                    continue;
                }

                rows.Add(Stamp(context, new Row
                {
                    ["queue_ticket_id"] = $"{q.QueueId}:{ticketId}",
                    ["queue_id"] = q.QueueId,
                    ["service_desk_id"] = q.Desk.ServiceDeskId,
                    ["queue_name"] = q.QueueName,
                    ["ticket_id"] = ticketId,
                    ["ticket_number"] = AtlassianJson.String(issue, "key")
                }, null, issues.Items.Count > 0 ? issues.FetchedAt : q.FetchedAt));
            }
        }

        return rows;
    }

    private async Task<HashSet<string>> ReadScopedQueueTicketIdsAsync(
        ReadContext context,
        IReadOnlyCollection<ServiceDeskInfo> desks,
        CancellationToken cancellationToken)
    {
        var projectIds = desks.Select(static d => d.ProjectId).Distinct(StringComparer.OrdinalIgnoreCase).ToList();
        if (projectIds.Count == 0)
        {
            return new HashSet<string>(StringComparer.Ordinal);
        }

        var jql = AtlassianJql.Build(new JqlIssueQuery(
            context.Scopes,
            projectIds,
            [],
            [],
            [],
            ["projectType = \"service_desk\""]));

        var found = await client.SearchIssuesAsync(context.Site, jql, [], null, cancellationToken).ConfigureAwait(false);
        return found.Items
            .Select(static i => AtlassianJson.String(i, "id"))
            .OfType<string>()
            .ToHashSet(StringComparer.Ordinal);
    }
}
