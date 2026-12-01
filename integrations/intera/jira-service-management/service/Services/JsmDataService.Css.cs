using Intera.Common.Infrastructure.Atlassian;
using Intera.JiraServiceManagement.Api.Clients;
using Intera.JiraServiceManagement.Api.Models;
using System.Globalization;
using System.Text.Json;

namespace Intera.JiraServiceManagement.Api.Services;

using Row = Dictionary<string, object?>;

public sealed partial class JsmDataService
{
    private static readonly HashSet<string> SensitiveQueryKeys = new(StringComparer.OrdinalIgnoreCase)
    {
        "token", "api_token", "apitoken", "access_token", "accesstoken",
        "jwt", "auth", "authorization", "key", "api_key", "apikey", "secret", "password"
    };

    // ---- Ticket SLAs (`jsm_ticket_slas` -> `css.ticket_slas`) -----------------------------------------------

    private async Task<List<Row>> LoadTicketSlasAsync(ReadContext context, CancellationToken cancellationToken)
    {
        var catalog = await ReadFieldCatalogAsync(context.Site, cancellationToken).ConfigureAwait(false);
        var fields = new List<string> { "project", "updated" };
        fields.AddRange(catalog.SlaFields.Select(static f => f.Id));

        var search = await SearchTicketsAsync(context, SlaSpec, fields, null, cancellationToken).ConfigureAwait(false);
        if (search.Issues.Count == 0)
        {
            return [];
        }

        var rows = new List<Row>();
        var fallbackIssues = new List<(string Id, string? Key)>();

        foreach (var issue in search.Issues)
        {
            var ticketId = AtlassianJson.String(issue, "id");
            if (ticketId is null)
            {
                continue;
            }

            var ticketKey = AtlassianJson.String(issue, "key");
            var f = AtlassianJson.Object(issue, "fields");

            if (catalog.SlaFields.Count > 0)
            {
                foreach (var slaField in catalog.SlaFields)
                {
                    if (AtlassianJson.Object(f, slaField.Id) is { } slaObj)
                    {
                        AppendSlaCycles(context, rows, ticketId, ticketKey, slaObj, slaField.Id, slaField.Name, search.FetchedAt);
                    }
                }
            }
            else
            {
                fallbackIssues.Add((ticketId, ticketKey));
            }
        }

        if (fallbackIssues.Count > 0)
        {
            EnsureWithinFanout(fallbackIssues.Count, JsmSources.TicketSlas);
            var perTicket = await FanOutAsync(fallbackIssues, item => client.TryGetServiceDeskPagedAsync(
                context.Site,
                $"rest/servicedeskapi/request/{Uri.EscapeDataString(item.Id)}/sla",
                null,
                ServiceDeskPageSize,
                reference: false,
                cancellationToken)).ConfigureAwait(false);

            for (var i = 0; i < fallbackIssues.Count; i++)
            {
                var (ticketId, ticketKey) = fallbackIssues[i];
                var slas = perTicket[i];
                foreach (var slaObj in slas.Items)
                {
                    AppendSlaCycles(context, rows, ticketId, ticketKey, slaObj, null, null, slas.FetchedAt);
                }
            }
        }

        return rows;
    }

    private static void AppendSlaCycles(
        ReadContext context,
        List<Row> rows,
        string ticketId,
        string? ticketKey,
        JsonElement slaObj,
        string? fallbackId,
        string? fallbackName,
        DateTime fetchedAt)
    {
        var metricId = AtlassianJson.String(slaObj, "id") ?? fallbackId ?? "sla";
        var metricName = AtlassianJson.String(slaObj, "name") ?? fallbackName ?? metricId;

        var cycleIndex = 0;
        foreach (var cycle in AtlassianJson.Array(slaObj, "completedCycles"))
        {
            var startedAt = AtlassianJson.Timestamp(cycle, "startTime") ?? AtlassianJson.Timestamp(cycle, "startDate");
            var completedAt = AtlassianJson.Timestamp(cycle, "stopTime") ?? AtlassianJson.Timestamp(cycle, "stopDate");
            var target = AtlassianJson.DurationMinutes(cycle, "goalDuration") ?? AtlassianJson.DurationMinutes(cycle, "goalTime");
            var elapsed = AtlassianJson.DurationMinutes(cycle, "elapsedTime");
            var remaining = AtlassianJson.DurationMinutes(cycle, "remainingTime")
                ?? (target is { } t && elapsed is { } e ? t - e : null);

            rows.Add(Stamp(context, new Row
            {
                ["sla_id"] = $"{ticketId}:{metricId}:{cycleIndex.ToString(CultureInfo.InvariantCulture)}",
                ["ticket_id"] = ticketId,
                ["ticket_number"] = ticketKey,
                ["sla_metric_id"] = metricId,
                ["sla_name"] = metricName,
                ["cycle_type"] = "completed",
                ["target_minutes"] = target,
                ["elapsed_minutes"] = elapsed,
                ["remaining_minutes"] = remaining,
                ["is_breached"] = AtlassianJson.Boolean(cycle, "breached") ?? false,
                ["is_paused"] = AtlassianJson.Boolean(cycle, "paused") ?? false,
                ["within_calendar_hours"] = AtlassianJson.Boolean(cycle, "withinCalendarHours"),
                ["started_at"] = startedAt,
                ["completed_at"] = completedAt
            }, completedAt ?? startedAt, fetchedAt));
            cycleIndex++;
        }

        if (AtlassianJson.Object(slaObj, "ongoingCycle") is { } ongoing
            && (AtlassianJson.Timestamp(ongoing, "startTime") ?? AtlassianJson.Timestamp(ongoing, "startDate")) is { } ongoingStart)
        {
            var target = AtlassianJson.DurationMinutes(ongoing, "goalDuration") ?? AtlassianJson.DurationMinutes(ongoing, "goalTime");
            var elapsed = AtlassianJson.DurationMinutes(ongoing, "elapsedTime");
            var remaining = AtlassianJson.DurationMinutes(ongoing, "remainingTime")
                ?? (target is { } t && elapsed is { } e ? t - e : null);

            rows.Add(Stamp(context, new Row
            {
                ["sla_id"] = $"{ticketId}:{metricId}:ongoing",
                ["ticket_id"] = ticketId,
                ["ticket_number"] = ticketKey,
                ["sla_metric_id"] = metricId,
                ["sla_name"] = metricName,
                ["cycle_type"] = "ongoing",
                ["target_minutes"] = target,
                ["elapsed_minutes"] = elapsed,
                ["remaining_minutes"] = remaining,
                ["is_breached"] = AtlassianJson.Boolean(ongoing, "breached") ?? false,
                ["is_paused"] = AtlassianJson.Boolean(ongoing, "paused") ?? false,
                ["within_calendar_hours"] = AtlassianJson.Boolean(ongoing, "withinCalendarHours"),
                ["started_at"] = ongoingStart,
                ["completed_at"] = null
            }, ongoingStart, fetchedAt));
        }
    }

    // ---- Ticket Metrics (`jsm_ticket_metrics` -> `css.ticket_metrics`) --------------------------------------

    private async Task<List<Row>> LoadTicketMetricsAsync(ReadContext context, CancellationToken cancellationToken)
    {
        var catalog = await ReadFieldCatalogAsync(context.Site, cancellationToken).ConfigureAwait(false);
        var groupField = catalog.FindByIdOrName(Options.GroupField);

        var fields = new HashSet<string>(StringComparer.Ordinal)
        {
            "project", "status", "assignee", "reporter", "created", "updated", "resolutiondate", "comment"
        };
        foreach (var slaField in catalog.SlaFields)
        {
            fields.Add(slaField.Id);
        }

        if (groupField is not null)
        {
            fields.Add(groupField.Id);
        }

        var search = await SearchTicketsAsync(context, MetricsSpec, [.. fields], null, cancellationToken).ConfigureAwait(false);
        if (search.Issues.Count == 0)
        {
            return [];
        }

        var issueIds = search.Issues
            .Select(static i => AtlassianJson.String(i, "id"))
            .OfType<string>()
            .Distinct(StringComparer.Ordinal)
            .ToList();

        var changelogsTask = ReadChangelogsAsync(context.Site, issueIds, [], cancellationToken);
        var statusesTask = ReadStatusCatalogAsync(context.Site, cancellationToken);
        await Task.WhenAll(changelogsTask, statusesTask).ConfigureAwait(false);
        var changelogs = await changelogsTask.ConfigureAwait(false);
        var statusCatalog = await statusesTask.ConfigureAwait(false);

        var rows = new List<Row>(search.Issues.Count);
        foreach (var issue in search.Issues)
        {
            var ticketId = AtlassianJson.String(issue, "id");
            if (ticketId is null)
            {
                continue;
            }

            changelogs.ByIssueId.TryGetValue(ticketId, out var histories);
            rows.Add(BuildTicketMetricRow(
                context,
                ticketId,
                issue,
                histories ?? [],
                statusCatalog,
                catalog.SlaFields,
                groupField,
                search.FetchedAt));
        }

        return rows;
    }

    private Row BuildTicketMetricRow(
        ReadContext context,
        string ticketId,
        JsonElement issue,
        IReadOnlyList<JsonElement> histories,
        StatusCatalog statusCatalog,
        IReadOnlyList<JsmFieldInfo> slaFields,
        JsmFieldInfo? groupField,
        DateTime fetchedAt)
    {
        var f = AtlassianJson.Object(issue, "fields");
        var createdAt = AtlassianJson.Timestamp(f, "created");
        var updatedAt = AtlassianJson.Timestamp(f, "updated");
        var resolutionDate = AtlassianJson.Timestamp(f, "resolutiondate");
        var statusObj = AtlassianJson.Object(f, "status");
        var currentStatusName = AtlassianJson.String(statusObj, "name");
        var currentCategoryKey = AtlassianJson.String(AtlassianJson.Object(statusObj, "statusCategory"), "key");
        var currentCssStatus = NormalizeStatus(currentStatusName, currentCategoryKey, context.ClosedStatuses);

        var currentAssigneeId = AtlassianJson.String(AtlassianJson.Object(f, "assignee"), "accountId");
        var requesterId = AtlassianJson.String(AtlassianJson.Object(f, "reporter"), "accountId");
        var (currentGroupId, _) = ExtractResponsibleGroup(f, groupField, null);

        DateTime? initiallyAssignedAt = null;
        DateTime? assignedAt = null;
        DateTime? assigneeUpdatedAt = null;
        DateTime? statusUpdatedAt = null;
        DateTime? requesterUpdatedAt = null;
        DateTime? firstSolvedAt = null;
        DateTime? latestSolvedAt = resolutionDate;

        var assigneeStations = new HashSet<string>(StringComparer.Ordinal);
        var groupStations = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        var sawAssigneeChange = false;
        var reopens = 0;

        // Track status timeline to compute calendar wait / on-hold minutes accurately.
        var statusChanges = new List<(DateTime At, string? FromCss, string? ToCss)>();

        var orderedHistories = histories
            .OrderBy(static h => AtlassianJson.Timestamp(h, "created") ?? DateTime.MinValue)
            .ToList();

        foreach (var history in orderedHistories)
        {
            var changedAt = AtlassianJson.Timestamp(history, "created");
            foreach (var item in AtlassianJson.Array(history, "items"))
            {
                var fieldId = AtlassianJson.String(item, "fieldId");
                var fieldName = AtlassianJson.String(item, "field");
                var fromVal = AtlassianJson.String(item, "from");
                var fromStr = AtlassianJson.String(item, "fromString");
                var toVal = AtlassianJson.String(item, "to");
                var toStr = AtlassianJson.String(item, "toString");

                if (string.Equals(fieldId, "assignee", StringComparison.OrdinalIgnoreCase)
                    || string.Equals(fieldName, "assignee", StringComparison.OrdinalIgnoreCase))
                {
                    sawAssigneeChange = true;
                    assigneeUpdatedAt = changedAt ?? assigneeUpdatedAt;
                    if (!string.IsNullOrWhiteSpace(fromVal))
                    {
                        assigneeStations.Add(fromVal);
                    }

                    if (!string.IsNullOrWhiteSpace(toVal) || !string.IsNullOrWhiteSpace(toStr))
                    {
                        if (!string.IsNullOrWhiteSpace(toVal))
                        {
                            assigneeStations.Add(toVal);
                        }

                        initiallyAssignedAt ??= changedAt;
                        assignedAt = changedAt;
                    }
                }
                else if (string.Equals(fieldId, "status", StringComparison.OrdinalIgnoreCase)
                    || string.Equals(fieldName, "status", StringComparison.OrdinalIgnoreCase))
                {
                    statusUpdatedAt = changedAt ?? statusUpdatedAt;
                    var fromCss = statusCatalog.ResolveCssStatus(fromVal, fromStr, context.ClosedStatuses);
                    var toCss = statusCatalog.ResolveCssStatus(toVal, toStr, context.ClosedStatuses);

                    if (changedAt is { } moment)
                    {
                        statusChanges.Add((moment, fromCss, toCss));
                    }

                    if (fromCss is "solved" or "closed" && toCss is "new" or "open" or "pending" or "on_hold")
                    {
                        reopens++;
                    }

                    if (toCss is "solved" or "closed" && changedAt is { } solvedMoment)
                    {
                        firstSolvedAt ??= solvedMoment;
                        latestSolvedAt = solvedMoment;
                    }
                }
                else if (string.Equals(fieldId, "reporter", StringComparison.OrdinalIgnoreCase)
                    || string.Equals(fieldName, "reporter", StringComparison.OrdinalIgnoreCase))
                {
                    requesterUpdatedAt = changedAt ?? requesterUpdatedAt;
                }
                else if (groupField is not null
                    && (string.Equals(fieldId, groupField.Id, StringComparison.OrdinalIgnoreCase)
                        || string.Equals(fieldName, groupField.Name, StringComparison.OrdinalIgnoreCase)))
                {
                    if (!string.IsNullOrWhiteSpace(fromStr ?? fromVal))
                    {
                        groupStations.Add((fromStr ?? fromVal)!);
                    }

                    if (!string.IsNullOrWhiteSpace(toStr ?? toVal))
                    {
                        groupStations.Add((toStr ?? toVal)!);
                    }
                }
            }
        }

        if (!string.IsNullOrWhiteSpace(currentAssigneeId))
        {
            assigneeStations.Add(currentAssigneeId);
            if (!sawAssigneeChange)
            {
                initiallyAssignedAt = createdAt;
                assignedAt = createdAt;
            }
        }

        if (!string.IsNullOrWhiteSpace(currentGroupId))
        {
            groupStations.Add(currentGroupId);
        }

        if (currentCssStatus is not ("solved" or "closed") && resolutionDate is null)
        {
            latestSolvedAt = null;
        }
        else
        {
            firstSolvedAt ??= resolutionDate;
            latestSolvedAt ??= firstSolvedAt;
        }

        // Inline comments -> replies & latest_comment_added_at + fallback first_response_at.
        var replies = 0;
        DateTime? latestCommentAt = null;
        DateTime? earliestPublicReplyAt = null;
        var commentContainer = AtlassianJson.Object(f, "comment");
        foreach (var c in AtlassianJson.Array(commentContainer, "comments"))
        {
            var cAt = AtlassianJson.Timestamp(c, "created");
            if (cAt is { } commentMoment && (latestCommentAt is null || commentMoment > latestCommentAt))
            {
                latestCommentAt = commentMoment;
            }

            var isPublic = AtlassianJson.Boolean(c, "jsdPublic") ?? AtlassianJson.Boolean(c, "public") ?? true;
            var authorId = AtlassianJson.String(AtlassianJson.Object(c, "author"), "accountId");
            if (isPublic && (requesterId is null || !string.Equals(authorId, requesterId, StringComparison.Ordinal)))
            {
                replies++;
                if (cAt is { } replyMoment && (earliestPublicReplyAt is null || replyMoment < earliestPublicReplyAt))
                {
                    earliestPublicReplyAt = replyMoment;
                }
            }
        }

        // SLA business durations & first_response_at.
        decimal? replyBusiness = null;
        DateTime? firstResponseAt = null;
        decimal? firstResBusiness = null;
        decimal? fullResBusiness = null;
        decimal? reqWaitBusiness = null;
        decimal? agentWaitBusiness = null;
        decimal? onHoldBusiness = null;

        foreach (var slaField in slaFields)
        {
            if (AtlassianJson.Object(f, slaField.Id) is not { } slaObj)
            {
                continue;
            }

            var slaName = AtlassianJson.String(slaObj, "name") ?? slaField.Name ?? string.Empty;
            var completed = AtlassianJson.Array(slaObj, "completedCycles").ToList();

            if (IsFirstResponseSlaName(slaName) && completed.Count > 0)
            {
                replyBusiness ??= AtlassianJson.DurationMinutes(completed[0], "elapsedTime");
                var stop = AtlassianJson.Timestamp(completed[0], "stopTime") ?? AtlassianJson.Timestamp(completed[0], "stopDate");
                if (stop is { } s && (firstResponseAt is null || s < firstResponseAt))
                {
                    firstResponseAt = s;
                }
            }
            else if (IsResolutionSlaName(slaName) && completed.Count > 0)
            {
                firstResBusiness ??= AtlassianJson.DurationMinutes(completed[0], "elapsedTime");
                if (currentCssStatus is "solved" or "closed")
                {
                    var total = completed.Select(static c => AtlassianJson.DurationMinutes(c, "elapsedTime") ?? 0m).Sum();
                    fullResBusiness ??= Math.Round(total, 2);
                }
            }
            else if (slaName.Contains("requester wait", StringComparison.OrdinalIgnoreCase) || slaName.Contains("customer wait", StringComparison.OrdinalIgnoreCase))
            {
                reqWaitBusiness ??= SumSlaElapsed(slaObj);
            }
            else if (slaName.Contains("agent work", StringComparison.OrdinalIgnoreCase) || slaName.Contains("agent wait", StringComparison.OrdinalIgnoreCase))
            {
                agentWaitBusiness ??= SumSlaElapsed(slaObj);
            }
            else if (slaName.Contains("on hold", StringComparison.OrdinalIgnoreCase) || slaName.Contains("on-hold", StringComparison.OrdinalIgnoreCase))
            {
                onHoldBusiness ??= SumSlaElapsed(slaObj);
            }
        }

        firstResponseAt ??= earliestPublicReplyAt;

        var replyCalendar = CalendarMinutesBetween(createdAt, firstResponseAt);
        var firstResCalendar = CalendarMinutesBetween(createdAt, firstSolvedAt);
        var fullResCalendar = currentCssStatus is "solved" or "closed"
            ? CalendarMinutesBetween(createdAt, latestSolvedAt)
            : null;

        var (reqWaitCalendar, agentWaitCalendar, onHoldCalendar) = ComputeCalendarWaitBuckets(
            createdAt,
            latestSolvedAt ?? fetchedAt,
            currentCssStatus,
            statusChanges);

        return Stamp(context, new Row
        {
            ["metric_id"] = ticketId,
            ["ticket_id"] = ticketId,
            ["created_at"] = createdAt,
            ["updated_at"] = updatedAt,
            ["assigned_at"] = assignedAt,
            ["initially_assigned_at"] = initiallyAssignedAt,
            ["solved_at"] = latestSolvedAt,
            ["status_updated_at"] = statusUpdatedAt,
            ["assignee_updated_at"] = assigneeUpdatedAt,
            ["requester_updated_at"] = requesterUpdatedAt,
            ["latest_comment_added_at"] = latestCommentAt,
            ["assignee_stations"] = (decimal)assigneeStations.Count,
            ["group_stations"] = (decimal)groupStations.Count,
            ["reopens"] = (decimal)reopens,
            ["replies"] = (decimal)replies,
            ["reply_time_business_minutes"] = replyBusiness,
            ["reply_time_calendar_minutes"] = replyCalendar,
            ["first_resolution_business_minutes"] = firstResBusiness,
            ["first_resolution_calendar_minutes"] = firstResCalendar,
            ["full_resolution_business_minutes"] = fullResBusiness,
            ["full_resolution_calendar_minutes"] = fullResCalendar,
            ["requester_wait_business_minutes"] = reqWaitBusiness,
            ["requester_wait_calendar_minutes"] = reqWaitCalendar,
            ["agent_wait_business_minutes"] = agentWaitBusiness,
            ["agent_wait_calendar_minutes"] = agentWaitCalendar,
            ["on_hold_business_minutes"] = onHoldBusiness,
            ["on_hold_calendar_minutes"] = onHoldCalendar
        }, updatedAt, fetchedAt);
    }

    private static decimal? SumSlaElapsed(JsonElement slaObj)
    {
        var total = 0m;
        var any = false;
        foreach (var cycle in AtlassianJson.Array(slaObj, "completedCycles"))
        {
            if (AtlassianJson.DurationMinutes(cycle, "elapsedTime") is { } m)
            {
                total += m;
                any = true;
            }
        }

        if (AtlassianJson.Object(slaObj, "ongoingCycle") is { } ongoing
            && AtlassianJson.DurationMinutes(ongoing, "elapsedTime") is { } ongoingMin)
        {
            total += ongoingMin;
            any = true;
        }

        return any ? Math.Round(total, 2) : null;
    }

    private static (decimal? RequesterWait, decimal? AgentWait, decimal? OnHold) ComputeCalendarWaitBuckets(
        DateTime? createdAt,
        DateTime endAt,
        string? currentCssStatus,
        IReadOnlyList<(DateTime At, string? FromCss, string? ToCss)> transitions)
    {
        if (createdAt is not { } start)
        {
            return (null, null, null);
        }

        var reqWait = 0d;
        var agentWait = 0d;
        var onHold = 0d;

        var cursor = start;
        var activeStatus = transitions.Count > 0 ? transitions[0].FromCss ?? "open" : currentCssStatus ?? "open";

        foreach (var (at, _, toCss) in transitions)
        {
            var clamped = at > endAt ? endAt : at;
            if (clamped > cursor)
            {
                AccumulateStatusMinutes(activeStatus, (clamped - cursor).TotalMinutes, ref reqWait, ref agentWait, ref onHold);
                cursor = clamped;
            }

            activeStatus = toCss ?? activeStatus;
            if (at >= endAt)
            {
                break;
            }
        }

        if (endAt > cursor)
        {
            AccumulateStatusMinutes(activeStatus, (endAt - cursor).TotalMinutes, ref reqWait, ref agentWait, ref onHold);
        }

        return (Math.Round((decimal)reqWait, 2), Math.Round((decimal)agentWait, 2), Math.Round((decimal)onHold, 2));
    }

    private static void AccumulateStatusMinutes(string? cssStatus, double minutes, ref double reqWait, ref double agentWait, ref double onHold)
    {
        switch (cssStatus)
        {
            case "pending":
                reqWait += minutes;
                break;
            case "on_hold":
                onHold += minutes;
                break;
            case "new" or "open":
                agentWait += minutes;
                break;
        }
    }

    private static decimal? CalendarMinutesBetween(DateTime? start, DateTime? end) =>
        start is { } s && end is { } e && e >= s ? Math.Round((decimal)(e - s).TotalMinutes, 2) : null;

    // ---- Ticket Comments (`jsm_ticket_comments` -> `css.ticket_comments`) -----------------------------------

    private async Task<List<Row>> LoadTicketCommentsAsync(ReadContext context, CancellationToken cancellationToken)
    {
        var search = await SearchTicketsAsync(
            context,
            SubresourceUpdatedSpec,
            ["project", "updated", "comment"],
            [ChannelPropertyKey],
            cancellationToken).ConfigureAwait(false);
        if (search.Issues.Count == 0)
        {
            return [];
        }

        EnsureWithinFanout(search.Issues.Count, JsmSources.TicketComments);

        var ticketList = search.Issues
            .Select(static i => (
                Id: AtlassianJson.String(i, "id"),
                Key: AtlassianJson.String(i, "key"),
                Channel: ExtractIssueChannel(i),
                InlineUpdated: ExtractInlineCommentUpdatedTimestamps(i)))
            .Where(static item => item.Id is not null)
            .Select(static item => (Id: item.Id!, item.Key, item.Channel, item.InlineUpdated))
            .ToList();

        var collections = await FanOutAsync(ticketList, t => client.TryGetServiceDeskPagedAsync(
            context.Site,
            $"rest/servicedeskapi/request/{Uri.EscapeDataString(t.Id)}/comment",
            [Param("public", "true"), Param("internal", "true")],
            ServiceDeskPageSize,
            reference: false,
            cancellationToken)).ConfigureAwait(false);

        var rows = new List<Row>();
        for (var i = 0; i < ticketList.Count; i++)
        {
            var ticket = ticketList[i];
            var comments = collections[i];
            var cssChannel = NormalizeChannel(ticket.Channel);

            foreach (var c in comments.Items)
            {
                var commentId = AtlassianJson.String(c, "id");
                if (commentId is null)
                {
                    continue;
                }

                var author = AtlassianJson.Object(c, "author");
                var createdAt = AtlassianJson.Timestamp(c, "created");
                var updatedAt = AtlassianJson.Timestamp(c, "updated")
                    ?? (ticket.InlineUpdated.TryGetValue(commentId, out var inlineUpd) ? inlineUpd : (DateTime?)null)
                    ?? createdAt;

                var bodyProp = AtlassianJson.Property(c, "body");
                var body = bodyProp is { ValueKind: JsonValueKind.Object } ? AdfText.ToText(bodyProp) : AtlassianJson.String(c, "body");

                rows.Add(Stamp(context, new Row
                {
                    ["comment_id"] = commentId,
                    ["ticket_id"] = ticket.Id,
                    ["ticket_number"] = ticket.Key,
                    ["author_id"] = AtlassianJson.String(author, "accountId"),
                    ["author_name"] = AtlassianJson.String(author, "displayName"),
                    ["body"] = body,
                    ["is_public"] = AtlassianJson.Boolean(c, "public") ?? AtlassianJson.Boolean(c, "jsdPublic") ?? true,
                    ["created_at"] = createdAt,
                    ["updated_at"] = updatedAt,
                    ["raw_channel"] = ticket.Channel,
                    ["css_channel"] = cssChannel
                }, updatedAt, comments.FetchedAt));
            }
        }

        return rows;
    }

    private static Dictionary<string, DateTime> ExtractInlineCommentUpdatedTimestamps(JsonElement issue)
    {
        var map = new Dictionary<string, DateTime>(StringComparer.Ordinal);
        var container = AtlassianJson.Object(AtlassianJson.Object(issue, "fields"), "comment");
        foreach (var c in AtlassianJson.Array(container, "comments"))
        {
            if (AtlassianJson.String(c, "id") is { } cid && AtlassianJson.Timestamp(c, "updated") is { } upd)
            {
                map[cid] = upd;
            }
        }

        return map;
    }

    // ---- Ticket Events (`jsm_ticket_events` -> `css.ticket_events`) -----------------------------------------

    private sealed record ChangelogBatch(
        IReadOnlyList<(string IssueId, JsonElement History)> All,
        IReadOnlyDictionary<string, List<JsonElement>> ByIssueId,
        DateTime FetchedAt);

    private async Task<ChangelogBatch> ReadChangelogsAsync(
        JsmSite site,
        IReadOnlyList<string> issueIds,
        IReadOnlyList<string> fieldIds,
        CancellationToken cancellationToken)
    {
        if (issueIds.Count == 0)
        {
            return new ChangelogBatch([], new Dictionary<string, List<JsonElement>>(), DateTime.UtcNow);
        }

        var sortedIds = issueIds.Distinct(StringComparer.Ordinal).Order(StringComparer.Ordinal).ToList();
        var sortedFields = fieldIds.Distinct(StringComparer.Ordinal).Order(StringComparer.Ordinal).ToList();
        var cacheKey = $"changelog|{string.Join(',', sortedIds)}|{string.Join(',', sortedFields)}";

        return await client.CachedAsync(site, cacheKey, reference: false, async ct =>
        {
            var chunks = await FanOutAsync(sortedIds.Chunk(1000), chunk => ReadChangelogChunkAsync(site, chunk, sortedFields, ct))
                .ConfigureAwait(false);
            var all = chunks.SelectMany(static c => c).ToList();
            var byIssue = new Dictionary<string, List<JsonElement>>(StringComparer.Ordinal);
            foreach (var (id, history) in all)
            {
                if (!byIssue.TryGetValue(id, out var list))
                {
                    list = [];
                    byIssue[id] = list;
                }

                list.Add(history);
            }

            return new ChangelogBatch(all, byIssue, DateTime.UtcNow);
        }, cancellationToken).ConfigureAwait(false);
    }

    private async Task<List<(string IssueId, JsonElement History)>> ReadChangelogChunkAsync(
        JsmSite site,
        IReadOnlyList<string> issueIds,
        IReadOnlyList<string> fieldIds,
        CancellationToken cancellationToken)
    {
        var result = new List<(string, JsonElement)>();
        string? nextPageToken = null;

        do
        {
            var body = new Dictionary<string, object?>
            {
                ["issueIdsOrKeys"] = issueIds,
                ["maxResults"] = 1000
            };

            if (fieldIds.Count > 0)
            {
                body["fieldIds"] = fieldIds;
            }

            if (nextPageToken is not null)
            {
                body["nextPageToken"] = nextPageToken;
            }

            var response = await client.PostAsync(site, "rest/api/3/changelog/bulkfetch", body, cancellationToken).ConfigureAwait(false);

            foreach (var issue in AtlassianJson.Array(response.Root, "issueChangeLogs"))
            {
                if (AtlassianJson.String(issue, "issueId") is { } issueId)
                {
                    result.AddRange(AtlassianJson.Array(issue, "changeHistories").Select(history => (issueId, history)));
                }
            }

            nextPageToken = AtlassianJson.String(response.Root, "nextPageToken");
        }
        while (nextPageToken is not null);

        return result;
    }

    private async Task<List<Row>> LoadTicketEventsAsync(ReadContext context, CancellationToken cancellationToken)
    {
        var search = await SearchTicketsAsync(context, SubresourceUpdatedSpec, ["project"], null, cancellationToken).ConfigureAwait(false);
        if (search.Issues.Count == 0)
        {
            return [];
        }

        var keyById = new Dictionary<string, string?>(StringComparer.Ordinal);
        foreach (var issue in search.Issues)
        {
            if (AtlassianJson.String(issue, "id") is { } id)
            {
                keyById[id] = AtlassianJson.String(issue, "key");
            }
        }

        var wantedFields = Keys(context.Query, "field_id");
        var narrowFields = wantedFields.Count is > 0 and <= 10 ? wantedFields : [];
        var changelogs = await ReadChangelogsAsync(context.Site, [.. keyById.Keys], narrowFields, cancellationToken).ConfigureAwait(false);

        var rows = new List<Row>();
        foreach (var (issueId, history) in changelogs.All)
        {
            keyById.TryGetValue(issueId, out var issueKey);
            var historyId = AtlassianJson.String(history, "id");
            var author = AtlassianJson.Object(history, "author");
            var createdAt = AtlassianJson.Timestamp(history, "created");
            var index = 0;

            foreach (var item in AtlassianJson.Array(history, "items"))
            {
                var fieldId = AtlassianJson.String(item, "fieldId");
                var fieldName = AtlassianJson.String(item, "field");
                var idxText = index.ToString(CultureInfo.InvariantCulture);
                index++;

                rows.Add(Stamp(context, new Row
                {
                    ["event_id"] = historyId is not null ? $"{historyId}:{idxText}" : $"{issueId}:{idxText}",
                    ["changelog_id"] = historyId,
                    ["ticket_id"] = issueId,
                    ["ticket_number"] = issueKey,
                    ["actor_id"] = AtlassianJson.String(author, "accountId"),
                    ["actor_name"] = AtlassianJson.String(author, "displayName"),
                    ["event_type"] = NormalizeEventType(fieldId, fieldName),
                    ["field_id"] = fieldId,
                    ["field_name"] = fieldName,
                    ["old_value"] = AtlassianJson.String(item, "fromString") ?? AtlassianJson.String(item, "from"),
                    ["new_value"] = AtlassianJson.String(item, "toString") ?? AtlassianJson.String(item, "to"),
                    ["created_at"] = createdAt
                }, createdAt, changelogs.FetchedAt));
            }
        }

        return rows;
    }

    private static Dictionary<string, (DateTime? SolvedAt, DateTime? ClosedAt)> ComputeStatusSolvedAndClosedTimestamps(
        IReadOnlyDictionary<string, List<JsonElement>> historiesByIssueId,
        StatusCatalog statusCatalog,
        IReadOnlySet<string> closedStatuses)
    {
        var result = new Dictionary<string, (DateTime? SolvedAt, DateTime? ClosedAt)>(StringComparer.Ordinal);
        foreach (var (issueId, histories) in historiesByIssueId)
        {
            DateTime? solvedAt = null;
            DateTime? closedAt = null;

            foreach (var history in histories.OrderBy(static h => AtlassianJson.Timestamp(h, "created") ?? DateTime.MinValue))
            {
                var at = AtlassianJson.Timestamp(history, "created");
                if (at is null)
                {
                    continue;
                }

                foreach (var item in AtlassianJson.Array(history, "items"))
                {
                    var fieldName = AtlassianJson.String(item, "fieldId") ?? AtlassianJson.String(item, "field");
                    if (!string.Equals(fieldName, "status", StringComparison.OrdinalIgnoreCase))
                    {
                        continue;
                    }

                    var toCss = statusCatalog.ResolveCssStatus(
                        AtlassianJson.String(item, "to"),
                        AtlassianJson.String(item, "toString"),
                        closedStatuses);
                    if (toCss == "solved")
                    {
                        solvedAt = at;
                    }
                    else if (toCss == "closed")
                    {
                        closedAt = at;
                        solvedAt ??= at;
                    }
                }
            }

            result[issueId] = (solvedAt, closedAt);
        }

        return result;
    }

    // ---- Ticket Attachments (`jsm_ticket_attachments` -> `css.ticket_attachments`) --------------------------

    private async Task<List<Row>> LoadTicketAttachmentsAsync(ReadContext context, CancellationToken cancellationToken)
    {
        var search = await SearchTicketsAsync(context, SubresourceUpdatedSpec, ["project", "updated"], null, cancellationToken).ConfigureAwait(false);
        if (search.Issues.Count == 0)
        {
            return [];
        }

        EnsureWithinFanout(search.Issues.Count, JsmSources.TicketAttachments);

        var tickets = search.Issues
            .Select(static i => (Id: AtlassianJson.String(i, "id"), Key: AtlassianJson.String(i, "key")))
            .Where(static t => t.Id is not null)
            .Select(static t => (Id: t.Id!, t.Key))
            .ToList();

        var perTicket = await FanOutAsync(tickets, async t =>
        {
            var attTask = client.TryGetServiceDeskPagedAsync(
                context.Site,
                $"rest/servicedeskapi/request/{Uri.EscapeDataString(t.Id)}/attachment",
                null,
                ServiceDeskPageSize,
                reference: false,
                cancellationToken);
            var comTask = client.TryGetServiceDeskPagedAsync(
                context.Site,
                $"rest/servicedeskapi/request/{Uri.EscapeDataString(t.Id)}/comment",
                [Param("public", "true"), Param("internal", "true"), Param("expand", "attachment")],
                ServiceDeskPageSize,
                reference: false,
                cancellationToken);

            await Task.WhenAll(attTask, comTask).ConfigureAwait(false);
            return (Ticket: t, Attachments: await attTask.ConfigureAwait(false), Comments: await comTask.ConfigureAwait(false));
        }).ConfigureAwait(false);

        var rows = new List<Row>();
        foreach (var (ticket, attachments, comments) in perTicket)
        {
            var commentByAttachmentId = new Dictionary<string, string>(StringComparer.Ordinal);
            foreach (var c in comments.Items)
            {
                var cid = AtlassianJson.String(c, "id");
                if (cid is null)
                {
                    continue;
                }

                var nestedAttObj = AtlassianJson.Object(c, "attachments") ?? AtlassianJson.Object(c, "attachment");
                var nestedItems = nestedAttObj is not null
                    ? AtlassianJson.Array(nestedAttObj, "values")
                    : AtlassianJson.Array(c, "attachments");

                foreach (var ca in nestedItems)
                {
                    if (ExtractAttachmentId(ca) is { } aid)
                    {
                        commentByAttachmentId.TryAdd(aid, cid);
                    }
                }
            }

            foreach (var att in attachments.Items)
            {
                var attachmentId = ExtractAttachmentId(att);
                if (attachmentId is null)
                {
                    continue;
                }

                var links = AtlassianJson.Object(att, "_links");
                var rawUrl = AtlassianJson.String(links, "content") ?? AtlassianJson.String(att, "content");
                var createdAt = AtlassianJson.Timestamp(att, "created");
                commentByAttachmentId.TryGetValue(attachmentId, out var commentId);

                rows.Add(Stamp(context, new Row
                {
                    ["attachment_id"] = attachmentId,
                    ["ticket_id"] = ticket.Id,
                    ["ticket_number"] = ticket.Key,
                    ["comment_id"] = commentId,
                    ["author_id"] = AtlassianJson.String(AtlassianJson.Object(att, "author"), "accountId"),
                    ["file_name"] = AtlassianJson.String(att, "filename"),
                    ["content_type"] = AtlassianJson.String(att, "mimeType"),
                    ["size_bytes"] = AtlassianJson.Decimal(att, "size"),
                    ["download_url"] = SanitizeDownloadUrl(rawUrl),
                    ["created_at"] = createdAt
                }, createdAt, attachments.FetchedAt));
            }
        }

        return rows;
    }

    private static string? ExtractAttachmentId(JsonElement att)
    {
        if (AtlassianJson.String(att, "id") is { } direct)
        {
            return direct;
        }

        var links = AtlassianJson.Object(att, "_links");
        return ExtractTrailingSegment(AtlassianJson.String(links, "jiraRest"))
            ?? ExtractTrailingSegment(AtlassianJson.String(links, "self"));
    }

    // ---- Satisfaction Ratings (`jsm_satisfaction_ratings` -> `css.ticket_satisfaction`) ---------------------

    private async Task<List<Row>> LoadSatisfactionRatingsAsync(ReadContext context, CancellationToken cancellationToken)
    {
        var catalog = await ReadFieldCatalogAsync(context.Site, cancellationToken).ConfigureAwait(false);

        var extraClauses = new List<string>();
        var dateMappings = new List<DateMapping>
        {
            new(JsmSources.SourceUpdatedAtField, "updated", Upper: false)
        };

        var fields = new List<string> { "project", "updated", "resolutiondate" };

        if (catalog.SatisfactionField is { } satField)
        {
            fields.Add(satField.Id);
            if (satField.Searchable != false && CleanClauseName(satField) is { } satClause)
            {
                extraClauses.Add($"{satClause} is not EMPTY");
            }
        }

        if (catalog.SatisfactionDateField is { } satDateField)
        {
            fields.Add(satDateField.Id);
            if (satDateField.Searchable != false && CleanClauseName(satDateField) is { } satDateClause)
            {
                dateMappings.Add(new DateMapping("created_at", satDateClause, Upper: true));
            }
            else
            {
                dateMappings.Add(new DateMapping("created_at", "updated", Upper: false));
            }
        }
        else
        {
            dateMappings.Add(new DateMapping("created_at", "updated", Upper: false));
        }

        var spec = new TicketReadSpec(dateMappings, DefaultTicketIdFields, DefaultTicketKeyFields, DefaultServiceDeskFields, extraClauses);
        var search = await SearchTicketsAsync(context, spec, fields, [FeedbackCommentPropertyKey], cancellationToken).ConfigureAwait(false);
        if (search.Issues.Count == 0)
        {
            return [];
        }

        var rows = new List<Row>();
        var fallbackIssues = new List<(string Id, string? Key, DateTime? FallbackDate, string? PropComment)>();

        foreach (var issue in search.Issues)
        {
            var ticketId = AtlassianJson.String(issue, "id");
            if (ticketId is null)
            {
                continue;
            }

            var ticketKey = AtlassianJson.String(issue, "key");
            var f = AtlassianJson.Object(issue, "fields");
            var satDate = catalog.SatisfactionDateField is { } sdf ? AtlassianJson.Timestamp(f, sdf.Id) : null;
            var fallbackDate = satDate ?? AtlassianJson.Timestamp(f, "resolutiondate") ?? AtlassianJson.Timestamp(f, "updated");
            var propComment = ExtractFeedbackCommentProperty(issue);

            if (catalog.SatisfactionField is { } sf && AtlassianJson.Property(f, sf.Id) is { } satProp)
            {
                var (stars, comment, created) = ParseFeedbackPayload(satProp);
                if (stars is { } rawRating)
                {
                    var ratingAt = created ?? fallbackDate;
                    rows.Add(BuildSatisfactionRow(context, ticketId, ticketKey, rawRating, comment ?? propComment, ratingAt, search.FetchedAt));
                }
            }
            else if (catalog.SatisfactionField is null)
            {
                fallbackIssues.Add((ticketId, ticketKey, fallbackDate, propComment));
            }
        }

        if (fallbackIssues.Count > 0)
        {
            EnsureWithinFanout(fallbackIssues.Count, JsmSources.SatisfactionRatings);
            var feedbacks = await FanOutAsync(fallbackIssues, item => client.TryGetAsync(
                context.Site,
                $"rest/servicedeskapi/request/{Uri.EscapeDataString(item.Id)}/feedback",
                null,
                reference: false,
                cancellationToken)).ConfigureAwait(false);

            for (var i = 0; i < fallbackIssues.Count; i++)
            {
                var item = fallbackIssues[i];
                var resp = feedbacks[i];
                if (resp is null)
                {
                    continue;
                }

                var (stars, comment, created) = ParseFeedbackPayload(resp.Root);
                if (stars is { } rawRating)
                {
                    rows.Add(BuildSatisfactionRow(
                        context,
                        item.Id,
                        item.Key,
                        rawRating,
                        comment ?? item.PropComment,
                        created ?? item.FallbackDate,
                        resp.FetchedAt));
                }
            }
        }

        return rows;
    }

    private static Row BuildSatisfactionRow(
        ReadContext context,
        string ticketId,
        string? ticketKey,
        decimal rawRating,
        string? comment,
        DateTime? createdAt,
        DateTime fetchedAt) =>
        Stamp(context, new Row
        {
            ["rating_id"] = $"{ticketId}:csat",
            ["ticket_id"] = ticketId,
            ["ticket_number"] = ticketKey,
            ["raw_rating"] = rawRating,
            ["css_rating"] = NormalizeSatisfactionRating(rawRating),
            ["score_percent"] = NormalizeSatisfactionScore(rawRating),
            ["comment"] = comment,
            ["created_at"] = createdAt
        }, createdAt, fetchedAt);

    private static (decimal? Stars, string? Comment, DateTime? CreatedAt) ParseFeedbackPayload(JsonElement element)
    {
        if (element.ValueKind == JsonValueKind.Number && element.TryGetDecimal(out var numeric))
        {
            return (numeric, null, null);
        }

        if (element.ValueKind != JsonValueKind.Object)
        {
            return (null, null, null);
        }

        var rating = AtlassianJson.Decimal(element, "rating") ?? AtlassianJson.Decimal(element, "score");
        string? comment = null;
        if (AtlassianJson.Property(element, "comment") is { } cProp)
        {
            comment = cProp.ValueKind == JsonValueKind.Object
                ? AtlassianJson.String(cProp, "body") ?? AdfText.ToText(cProp)
                : AtlassianJson.Text(cProp);
        }

        var created = AtlassianJson.Timestamp(element, "created") ?? AtlassianJson.Timestamp(element, "createdDate");
        return (rating, comment, created);
    }

    private static string? ExtractFeedbackCommentProperty(JsonElement issue)
    {
        if (AtlassianJson.Object(issue, "properties") is not { } props
            || AtlassianJson.Property(props, FeedbackCommentPropertyKey) is not { } fbProp)
        {
            return null;
        }

        if (fbProp.ValueKind == JsonValueKind.Object)
        {
            if (AtlassianJson.Property(fbProp, "value") is { } val)
            {
                return val.ValueKind == JsonValueKind.Object
                    ? AtlassianJson.String(val, "comment") ?? AtlassianJson.String(val, "body")
                    : AtlassianJson.Text(val);
            }

            return AtlassianJson.String(fbProp, "comment") ?? AtlassianJson.String(fbProp, "body");
        }

        return AtlassianJson.Text(fbProp);
    }

    // ---- Canonical CSS Normalizers & Guards -----------------------------------------------------------------

    internal static string? NormalizeStatus(string? statusName, string? statusCategoryKey, IReadOnlySet<string>? closedStatuses = null)
    {
        if (string.IsNullOrWhiteSpace(statusName) && string.IsNullOrWhiteSpace(statusCategoryKey))
        {
            return null;
        }

        var trimmed = statusName?.Trim() ?? string.Empty;
        if (trimmed.Length > 0 && closedStatuses is not null && closedStatuses.Contains(trimmed))
        {
            return "closed";
        }

        var lower = trimmed.ToLowerInvariant();
        switch (lower)
        {
            case "new" or "to do" or "openrequest":
                return "new";
            case "open" or "in progress" or "waiting for support" or "under investigation" or "reopened" or "in review" or "escalated":
                return "open";
            case "pending" or "waiting for customer" or "waiting for approval" or "awaiting customer":
                return "pending";
            case "on hold" or "on_hold" or "hold" or "waiting for third party" or "waiting for vendor" or "blocked":
                return "on_hold";
            case "resolved" or "done" or "completed" or "solved":
                return "solved";
            case "closed" or "canceled" or "cancelled" or "declined":
                return "closed";
        }

        if (lower.Contains("waiting for customer", StringComparison.Ordinal) || lower.Contains("pending", StringComparison.Ordinal))
        {
            return "pending";
        }

        if (lower.Contains("hold", StringComparison.Ordinal))
        {
            return "on_hold";
        }

        return statusCategoryKey?.Trim().ToLowerInvariant() switch
        {
            "new" => "new",
            "indeterminate" => "open",
            "done" => "solved",
            _ => "unknown"
        };
    }

    internal static string? NormalizePriority(string? priorityName)
    {
        if (string.IsNullOrWhiteSpace(priorityName))
        {
            return null;
        }

        return priorityName.Trim().ToLowerInvariant() switch
        {
            "highest" or "critical" or "blocker" or "urgent" or "p1" or "sev-1" => "urgent",
            "high" or "major" or "p2" or "sev-2" => "high",
            "medium" or "normal" or "standard" or "p3" or "sev-3" => "normal",
            "low" or "lowest" or "minor" or "trivial" or "p4" or "p5" or "sev-4" => "low",
            var other => other
        };
    }

    internal static string? NormalizeChannel(string? channel)
    {
        if (string.IsNullOrWhiteSpace(channel))
        {
            return null;
        }

        return channel.Trim().ToLowerInvariant() switch
        {
            "email" or "mail" => "email",
            "portal" or "web" or "help_center" or "customer_portal" => "portal",
            "phone" or "voice" or "cti" or "opsgenie_phone" => "phone",
            "chat" or "slack" or "teams" or "ms_teams" or "messaging" or "virtual_agent" => "chat",
            "api" or "rest" or "jira" => "api",
            _ => "other"
        };
    }

    internal static decimal? NormalizeSatisfactionScore(decimal? rawStars)
    {
        if (rawStars is not { } stars || stars < 1m || stars > 5m)
        {
            return null;
        }

        return Math.Round((stars - 1m) * 25m, 2);
    }

    internal static string? NormalizeSatisfactionRating(decimal? rawStars)
    {
        if (rawStars is not { } stars || stars < 1m || stars > 5m)
        {
            return null;
        }

        return stars >= 4m ? "good"
            : stars >= 3m ? "neutral"
            : "bad";
    }

    internal static string NormalizeEventType(string? fieldId, string? fieldName)
    {
        var key = (fieldId ?? fieldName ?? string.Empty).Trim().ToLowerInvariant();
        return key switch
        {
            "status" => "status_change",
            "assignee" => "assignment_change",
            "priority" => "priority_change",
            "resolution" => "resolution_change",
            _ when fieldName is not null && fieldName.Contains("request type", StringComparison.OrdinalIgnoreCase) => "request_type_change",
            _ => "field_change"
        };
    }

    internal static string? SanitizeDownloadUrl(string? rawUrl)
    {
        if (string.IsNullOrWhiteSpace(rawUrl))
        {
            return null;
        }

        if (!Uri.TryCreate(rawUrl.Trim(), UriKind.Absolute, out var uri)
            || (uri.Scheme != Uri.UriSchemeHttps && uri.Scheme != Uri.UriSchemeHttp))
        {
            return null;
        }

        var builder = new UriBuilder(uri)
        {
            UserName = string.Empty,
            Password = string.Empty,
            Fragment = string.Empty
        };

        if (!string.IsNullOrEmpty(uri.Query))
        {
            var kept = uri.Query.TrimStart('?')
                .Split('&', StringSplitOptions.RemoveEmptyEntries)
                .Where(static part =>
                {
                    var eq = part.IndexOf('=');
                    var key = Uri.UnescapeDataString(eq >= 0 ? part[..eq] : part);
                    return !SensitiveQueryKeys.Contains(key);
                })
                .ToList();
            builder.Query = kept.Count > 0 ? string.Join("&", kept) : string.Empty;
        }

        return builder.Uri.AbsoluteUri;
    }

    private static bool IsFirstResponseSlaName(string? name) =>
        name is not null
        && (name.Contains("first response", StringComparison.OrdinalIgnoreCase)
            || name.Contains("first reply", StringComparison.OrdinalIgnoreCase)
            || name.Contains("time to response", StringComparison.OrdinalIgnoreCase));

    private static bool IsResolutionSlaName(string? name) =>
        name is not null && name.Contains("resolution", StringComparison.OrdinalIgnoreCase);

    private void EnsureWithinFanout(int ticketCount, string sourceName)
    {
        if (ticketCount > Options.MaxFanoutTickets)
        {
            throw new AtlassianRequestException(
                $"Reading {sourceName} across {ticketCount} tickets exceeds Jsm:MaxFanoutTickets ({Options.MaxFanoutTickets}). Narrow the query with ticket_id, service_desk_id, or a date range.");
        }
    }
}
