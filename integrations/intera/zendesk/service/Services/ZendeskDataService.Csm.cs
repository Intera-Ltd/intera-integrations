using Intera.Common.Models.Query;
using Intera.Zendesk.Api.Infrastructure;
using System.Globalization;
using System.Text.Json;

namespace Intera.Zendesk.Api.Services;

using Row = Dictionary<string, object?>;

/// <summary>
/// Customer Support Management (<c>csm</c>) standard sources and value normalizers: aggregated SLA cycles
/// (<c>ticket_sla</c>), flattened ticket audit events (<c>ticket_audits</c>), comment attachment metadata
/// (<c>ticket_attachments</c>), and canonical status / channel / role / CSAT conversions.
/// </summary>
public sealed partial class ZendeskDataService
{
    private async Task<List<Row>> LoadTicketSlasAsync(ReadContext context, CancellationToken cancellationToken)
    {
        var (events, fetchedAt) = await ReadMetricEventsRawAsync(context.Query, "started_at", stopAtUpperBound: false, cancellationToken).ConfigureAwait(false);

        var rows = new List<Row>();
        var groups = events
            .Select(static e => (
                TicketId: ZendeskJson.String(e, "ticket_id"),
                Metric: ZendeskJson.String(e, "metric"),
                InstanceId: ZendeskJson.String(e, "instance_id"),
                Event: e))
            .Where(static item => item.TicketId is not null && item.Metric is not null && item.InstanceId is not null)
            .GroupBy(static item => (TicketId: item.TicketId!, Metric: item.Metric!, InstanceId: item.InstanceId!));

        foreach (var group in groups)
        {
            var ordered = group
                .Select(static item => item.Event)
                .OrderBy(static e => long.TryParse(ZendeskJson.String(e, "id"), NumberStyles.Integer, CultureInfo.InvariantCulture, out var id) ? id : long.MaxValue)
                .ThenBy(static e => ZendeskJson.Timestamp(e, "time") ?? DateTime.MinValue)
                .ToList();

            var row = FoldSlaCycle(context, group.Key.TicketId, group.Key.Metric, group.Key.InstanceId, ordered, fetchedAt);
            if (row is not null)
            {
                rows.Add(row);
            }
        }

        return rows;
    }

    private async Task<List<Row>> LoadTicketAuditsAsync(ReadContext context, CancellationToken cancellationToken)
    {
        var ids = await ResolveTicketIdsForSubresourceAsync(context.Query, "ticket_audits", cancellationToken).ConfigureAwait(false);
        var collections = await FanOutAsync(
            ids,
            id => client.TryGetPagedAsync($"api/v2/tickets/{id}/audits", "audits", PageSize, cancellationToken)).ConfigureAwait(false);

        var rows = new List<Row>();
        for (var index = 0; index < ids.Count; index++)
        {
            var collection = collections[index];
            foreach (var audit in collection.Items)
            {
                var auditId = ZendeskJson.String(audit, "id");
                var ticketId = ZendeskJson.String(audit, "ticket_id") ?? ids[index];
                var actorId = ZendeskJson.String(audit, "author_id");
                var createdAt = ZendeskJson.Timestamp(audit, "created_at");
                var viaChannel = ZendeskJson.String(ZendeskJson.Object(audit, "via"), "channel");
                var csmChannel = NormalizeChannel(viaChannel);

                var evIndex = 0;
                foreach (var ev in ZendeskJson.Array(audit, "events"))
                {
                    var rawEvId = ZendeskJson.String(ev, "id") ?? evIndex.ToString(CultureInfo.InvariantCulture);
                    var eventId = auditId is not null ? $"{auditId}:{rawEvId}" : rawEvId;
                    evIndex++;

                    rows.Add(Stamp(context, new Row
                    {
                        ["event_id"] = eventId,
                        ["audit_id"] = auditId,
                        ["ticket_id"] = ticketId,
                        ["actor_id"] = actorId,
                        ["event_type"] = ZendeskJson.String(ev, "type"),
                        ["field_name"] = ZendeskJson.String(ev, "field_name"),
                        ["old_value"] = FormatAuditValue(ZendeskJson.Property(ev, "previous_value")),
                        ["new_value"] = FormatAuditValue(ZendeskJson.Property(ev, "value")),
                        ["created_at"] = createdAt,
                        ["via_channel"] = viaChannel,
                        ["csm_channel"] = csmChannel
                    }, createdAt, collection.FetchedAt));
                }
            }
        }

        return rows;
    }

    private async Task<List<Row>> LoadTicketAttachmentsAsync(ReadContext context, CancellationToken cancellationToken)
    {
        var (ids, collections) = await FetchTicketCommentsRawAsync(context.Query, "ticket_attachments", cancellationToken).ConfigureAwait(false);

        var rows = new List<Row>();
        for (var index = 0; index < ids.Count; index++)
        {
            var collection = collections[index];
            foreach (var comment in collection.Items)
            {
                var commentId = ZendeskJson.String(comment, "id");
                var createdAt = ZendeskJson.Timestamp(comment, "created_at");

                foreach (var attachment in ZendeskJson.Array(comment, "attachments"))
                {
                    rows.Add(Stamp(context, new Row
                    {
                        ["attachment_id"] = ZendeskJson.String(attachment, "id"),
                        ["ticket_id"] = ids[index],
                        ["comment_id"] = commentId,
                        ["file_name"] = ZendeskJson.String(attachment, "file_name"),
                        ["content_type"] = ZendeskJson.String(attachment, "content_type"),
                        ["size_bytes"] = ZendeskJson.Decimal(attachment, "size"),
                        ["download_url"] = ZendeskJson.String(attachment, "content_url"),
                        ["is_inline"] = ZendeskJson.Boolean(attachment, "inline"),
                        ["created_at"] = createdAt
                    }, createdAt, collection.FetchedAt));
                }
            }
        }

        return rows;
    }

    private static Row? FoldSlaCycle(
        ReadContext context,
        string ticketId,
        string metric,
        string instanceId,
        IReadOnlyList<JsonElement> events,
        DateTime fetchedAt)
    {
        var hasActivate = false;
        var hasSla = false;
        var isBreached = false;
        DateTime? scheduledBreachAt = null;
        DateTime? breachOccurredAt = null;
        DateTime? startedAt = null;
        DateTime? completedAt = null;
        DateTime? latestEventAt = null;
        string? policyId = null;
        string? policyTitle = null;
        decimal? targetMinutes = null;
        bool? businessHours = null;
        decimal? statusCalendar = null;
        decimal? statusBusiness = null;

        DateTime? activeSince = null;
        var openCalendarMinutes = 0m;

        foreach (var e in events)
        {
            var deleted = ZendeskJson.Boolean(e, "deleted") ?? false;
            if (deleted)
            {
                continue;
            }

            var type = ZendeskJson.String(e, "type");
            var time = ZendeskJson.Timestamp(e, "time");
            var isBreachEvent = string.Equals(type, "breach", StringComparison.OrdinalIgnoreCase);
            if (!isBreachEvent && time is { } moment)
            {
                latestEventAt = moment;
            }

            if (ZendeskJson.Object(e, "sla") is { } sla)
            {
                hasSla = true;
                if (scheduledBreachAt is { } prevBreach && time is { } applyAt && prevBreach <= applyAt)
                {
                    isBreached = true;
                    breachOccurredAt = prevBreach;
                }

                scheduledBreachAt = null;
                var policy = ZendeskJson.Object(sla, "policy");
                policyId = ZendeskJson.String(policy, "id") ?? policyId;
                policyTitle = ZendeskJson.String(policy, "title") ?? policyTitle;
                targetMinutes = ZendeskJson.Decimal(sla, "target") ?? targetMinutes;
                businessHours = ZendeskJson.Boolean(sla, "business_hours") ?? businessHours;
            }

            if (ZendeskJson.Object(e, "status") is { } status)
            {
                statusCalendar = ZendeskJson.Decimal(status, "calendar") ?? statusCalendar;
                statusBusiness = ZendeskJson.Decimal(status, "business") ?? statusBusiness;
            }

            if (string.Equals(type, "activate", StringComparison.OrdinalIgnoreCase))
            {
                hasActivate = true;
                completedAt = null;
                if (time is { } activatedAt)
                {
                    startedAt ??= activatedAt;
                    activeSince ??= activatedAt;
                }
            }
            else if (string.Equals(type, "pause", StringComparison.OrdinalIgnoreCase))
            {
                if (scheduledBreachAt is { } prevBreach && time is { } pauseAt && prevBreach <= pauseAt)
                {
                    isBreached = true;
                    breachOccurredAt = prevBreach;
                }

                scheduledBreachAt = null;
                if (activeSince is { } start && time is { } pausedAt && pausedAt > start)
                {
                    openCalendarMinutes += (decimal)(pausedAt - start).TotalMinutes;
                }

                activeSince = null;
            }
            else if (string.Equals(type, "fulfill", StringComparison.OrdinalIgnoreCase))
            {
                completedAt = time;
                if (scheduledBreachAt is { } prevBreach && time is { } fulfillAt && prevBreach <= fulfillAt)
                {
                    isBreached = true;
                    breachOccurredAt = prevBreach;
                }

                scheduledBreachAt = null;
                if (activeSince is { } start && time is { } fulfilledAt && fulfilledAt > start)
                {
                    openCalendarMinutes += (decimal)(fulfilledAt - start).TotalMinutes;
                }

                activeSince = null;
            }
            else if (isBreachEvent)
            {
                if (completedAt is { } done)
                {
                    if (time is { } breachAt && breachAt <= done)
                    {
                        isBreached = true;
                        breachOccurredAt = breachAt;
                    }
                }
                else
                {
                    scheduledBreachAt = time;
                }
            }
        }

        // Drop cycles whose initial `activate` predates the incremental stream's `start_time`.
        if (!hasSla || !hasActivate)
        {
            return null;
        }

        var cutoff = completedAt ?? fetchedAt;
        if (scheduledBreachAt is { } pendingBreach && pendingBreach <= cutoff)
        {
            isBreached = true;
            breachOccurredAt = pendingBreach;
        }

        if (breachOccurredAt is { } bAt && (latestEventAt is null || bAt > latestEventAt))
        {
            latestEventAt = bAt;
        }

        if (completedAt is null && activeSince is { } runningStart && fetchedAt > runningStart)
        {
            openCalendarMinutes += (decimal)(fetchedAt - runningStart).TotalMinutes;
        }

        decimal? elapsedMinutes;
        if (businessHours == true)
        {
            elapsedMinutes = statusBusiness;
        }
        else if (completedAt is not null)
        {
            elapsedMinutes = statusCalendar ?? Math.Round(openCalendarMinutes, 2);
        }
        else
        {
            elapsedMinutes = activeSince is not null || openCalendarMinutes > 0m
                ? Math.Round(Math.Max(statusCalendar ?? 0m, openCalendarMinutes), 2)
                : statusCalendar;
        }

        var remainingMinutes = targetMinutes is { } target && elapsedMinutes is { } elapsed
            ? target - elapsed
            : (decimal?)null;

        return Stamp(context, new Row
        {
            ["sla_id"] = $"{ticketId}:{metric}:{instanceId}",
            ["ticket_id"] = ticketId,
            ["sla_name"] = metric,
            ["sla_policy_id"] = policyId,
            ["sla_policy_title"] = policyTitle,
            ["business_hours"] = businessHours,
            ["target_minutes"] = targetMinutes,
            ["elapsed_minutes"] = elapsedMinutes,
            ["remaining_minutes"] = remainingMinutes,
            ["is_breached"] = isBreached,
            ["started_at"] = startedAt,
            ["completed_at"] = completedAt
        }, latestEventAt, fetchedAt);
    }

    internal static List<string> ResolveUserRoleFilter(QueryRequest? query)
    {
        var nativeRoles = Keys(query, "role")
            .Where(role => Roles.Contains(role, StringComparer.OrdinalIgnoreCase))
            .Select(static role => role.ToLowerInvariant())
            .Distinct(StringComparer.Ordinal)
            .ToList();

        var csmRoles = Keys(query, "csm_role");
        if (csmRoles.Count == 0)
        {
            return nativeRoles;
        }

        var mappedCsm = new List<string>(csmRoles.Count);
        foreach (var csmRole in csmRoles)
        {
            var mapped = csmRole.Trim().ToLowerInvariant() switch
            {
                "customer" => "end-user",
                "agent" => "agent",
                "admin" => "admin",
                _ => null
            };
            if (mapped is null)
            {
                // Includes 'other' / 'unknown' — do not narrow by csm_role at the HTTP endpoint.
                return nativeRoles;
            }

            if (!mappedCsm.Contains(mapped, StringComparer.Ordinal))
            {
                mappedCsm.Add(mapped);
            }
        }

        return nativeRoles.Count == 0
            ? mappedCsm
            : [.. nativeRoles.Where(role => mappedCsm.Contains(role, StringComparer.Ordinal))];
    }

    internal static string? NormalizeStatus(string? status)
    {
        if (string.IsNullOrWhiteSpace(status))
        {
            return null;
        }

        return status.Trim().ToLowerInvariant() switch
        {
            "new" => "new",
            "open" => "open",
            "pending" => "pending",
            "hold" or "on_hold" => "on_hold",
            "solved" => "solved",
            "closed" => "closed",
            _ => "unknown"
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
            "web" or "help_center" => "portal",
            "voice" or "phone" or "cti" => "phone",
            "chat" or "native_messaging" or "messaging" or "whatsapp" or "facebook" or "line" or "wechat" => "chat",
            "api" or "sunshine_conversations_api" => "api",
            _ => "other"
        };
    }

    internal static string? NormalizeRole(string? role)
    {
        if (string.IsNullOrWhiteSpace(role))
        {
            return null;
        }

        return role.Trim().ToLowerInvariant() switch
        {
            "end-user" => "customer",
            "agent" => "agent",
            "admin" => "admin",
            _ => "other"
        };
    }

    internal static decimal? NormalizeSatisfactionScore(string? score)
    {
        if (string.IsNullOrWhiteSpace(score))
        {
            return null;
        }

        return score.Trim().ToLowerInvariant() switch
        {
            "good" => 100m,
            "bad" => 0m,
            _ => null
        };
    }

    internal static string? FormatAuditValue(JsonElement? element)
    {
        if (element is not { } value || value.ValueKind is JsonValueKind.Null or JsonValueKind.Undefined)
        {
            return null;
        }

        return value.ValueKind switch
        {
            JsonValueKind.Array => ZendeskJson.Join(value.EnumerateArray().Select(ZendeskJson.Text)),
            JsonValueKind.Object => value.EnumerateObject().Any() ? value.GetRawText() : null,
            _ => ZendeskJson.Text(value)
        };
    }
}
