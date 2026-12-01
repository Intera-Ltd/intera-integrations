using Intera.Common.Infrastructure.Atlassian;
using Intera.JiraServiceManagement.Api.Clients;
using System.Text.Json;

namespace Intera.JiraServiceManagement.Api.Services;

using Row = Dictionary<string, object?>;

public sealed partial class JsmDataService
{
    private const int UserPageSize = 1000;

    // ---- Service Desks --------------------------------------------------------------------------------------

    private Task<ServiceDeskCatalog> ReadServiceDesksAsync(JsmSite site, CancellationToken cancellationToken) =>
        client.CachedAsync(site, "service-desks", reference: true, async ct =>
        {
            var sdTask = client.GetServiceDeskPagedAsync(site, "rest/servicedeskapi/servicedesk", null, ServiceDeskPageSize, reference: true, ct);
            var projTask = client.GetPlatformPagedAsync(
                site,
                "rest/api/3/project/search",
                [Param("expand", "description,lead"), Param("typeKey", "service_desk"), Param("status", "live"), Param("status", "archived")],
                "values",
                pageSize: 100,
                reference: true,
                ct);

            await Task.WhenAll(sdTask, projTask).ConfigureAwait(false);
            var sds = await sdTask.ConfigureAwait(false);
            var projects = await projTask.ConfigureAwait(false);

            var projectById = new Dictionary<string, JsonElement>(StringComparer.OrdinalIgnoreCase);
            foreach (var p in projects.Items)
            {
                if (AtlassianJson.String(p, "id") is { } pid)
                {
                    projectById[pid] = p;
                }
            }

            var items = new List<ServiceDeskInfo>();
            foreach (var sd in sds.Items)
            {
                var sdId = AtlassianJson.String(sd, "id");
                var projId = AtlassianJson.String(sd, "projectId");
                var projKey = AtlassianJson.String(sd, "projectKey");
                if (sdId is null || projId is null || projKey is null)
                {
                    continue;
                }

                projectById.TryGetValue(projId, out var proj);
                var hasProj = proj.ValueKind == JsonValueKind.Object;
                var lead = hasProj ? AtlassianJson.Object(proj, "lead") : null;
                var links = AtlassianJson.Object(sd, "_links");

                items.Add(new ServiceDeskInfo(
                    sdId,
                    projId,
                    projKey,
                    AtlassianJson.String(sd, "projectName") ?? (hasProj ? AtlassianJson.String(proj, "name") : null) ?? projKey,
                    AtlassianJson.String(lead, "accountId"),
                    AtlassianJson.String(lead, "displayName"),
                    hasProj ? AtlassianJson.String(proj, "description") : null,
                    AtlassianJson.String(links, "portal") ?? $"{site.Url}/servicedesk/customer/portal/{sdId}",
                    hasProj && (AtlassianJson.Boolean(proj, "archived") ?? false)));
            }

            return new ServiceDeskCatalog(items, sds.FetchedAt);
        }, cancellationToken);

    private sealed record ServiceDeskCatalog(IReadOnlyList<ServiceDeskInfo> Items, DateTime FetchedAt);

    /// <summary>
    /// Resolves the Service Desks in scope for <paramref name="context"/>, intersecting deployment <c>ServiceDeskIds</c>,
    /// instance <c>X-Jsm-Service-Desks</c>, and optional query filter values on <c>service_desk_id</c>, <c>project_id</c>
    /// or <c>project_key</c>.
    /// </summary>
    private async Task<(IReadOnlyList<ServiceDeskInfo> Desks, bool Narrowed, DateTime FetchedAt)> ResolveServiceDesksAsync(
        ReadContext context,
        IReadOnlyCollection<string>? queryValues,
        CancellationToken cancellationToken)
    {
        var catalog = await ReadServiceDesksAsync(context.Site, cancellationToken).ConfigureAwait(false);
        IEnumerable<ServiceDeskInfo> current = catalog.Items;
        var narrowed = false;

        if (context.DeploymentServiceDesks.Count > 0)
        {
            narrowed = true;
            current = current.Where(sd => MatchesServiceDesk(sd, context.DeploymentServiceDesks));
        }

        if (context.InstanceServiceDesks.Count > 0)
        {
            narrowed = true;
            current = current.Where(sd => MatchesServiceDesk(sd, context.InstanceServiceDesks));
        }

        if (queryValues is { Count: > 0 })
        {
            narrowed = true;
            var filterSet = queryValues.ToHashSet(StringComparer.OrdinalIgnoreCase);
            current = current.Where(sd => MatchesServiceDesk(sd, filterSet));
        }

        return ([.. current], narrowed, catalog.FetchedAt);
    }

    private static bool MatchesServiceDesk(ServiceDeskInfo sd, IReadOnlySet<string> values) =>
        values.Contains(sd.ServiceDeskId) || values.Contains(sd.ProjectId) || values.Contains(sd.ProjectKey);

    private async Task<List<Row>> LoadServiceDesksAsync(ReadContext context, CancellationToken cancellationToken)
    {
        var filterValues = Keys(context.Query, "service_desk_id", "project_id", "project_key");
        var (desks, _, fetchedAt) = await ResolveServiceDesksAsync(context, filterValues, cancellationToken).ConfigureAwait(false);

        return
        [
            .. desks.Select(sd => Stamp(context, new Row
            {
                ["service_desk_id"] = sd.ServiceDeskId,
                ["project_id"] = sd.ProjectId,
                ["project_key"] = sd.ProjectKey,
                ["project_name"] = sd.ProjectName,
                ["lead_account_id"] = sd.LeadAccountId,
                ["lead_name"] = sd.LeadName,
                ["description"] = sd.Description,
                ["portal_url"] = sd.PortalUrl,
                ["archived"] = sd.Archived
            }, null, fetchedAt))
        ];
    }

    // ---- Organizations & Organization Users -----------------------------------------------------------------

    private async Task<(IReadOnlyList<JsonElement> Items, DateTime FetchedAt)> ReadOrganizationsInScopeAsync(
        ReadContext context,
        CancellationToken cancellationToken)
    {
        var (desks, narrowed, _) = await ResolveServiceDesksAsync(context, null, cancellationToken).ConfigureAwait(false);
        if (narrowed)
        {
            if (desks.Count == 0)
            {
                return ([], DateTime.UtcNow);
            }

            var perDesk = await FanOutAsync(desks, sd => client.TryGetServiceDeskPagedAsync(
                context.Site,
                $"rest/servicedeskapi/servicedesk/{Uri.EscapeDataString(sd.ServiceDeskId)}/organization",
                null,
                ServiceDeskPageSize,
                reference: true,
                cancellationToken)).ConfigureAwait(false);

            var fetched = perDesk.Count > 0 ? perDesk.Min(static c => c.FetchedAt) : DateTime.UtcNow;
            var deduped = perDesk
                .SelectMany(static c => c.Items)
                .Where(static o => AtlassianJson.String(o, "id") is not null)
                .DistinctBy(static o => AtlassianJson.String(o, "id")!, StringComparer.Ordinal)
                .ToList();
            return (deduped, fetched);
        }

        var all = await client.GetServiceDeskPagedAsync(
            context.Site,
            "rest/servicedeskapi/organization",
            null,
            ServiceDeskPageSize,
            reference: true,
            cancellationToken).ConfigureAwait(false);
        return (all.Items, all.FetchedAt);
    }

    private async Task<List<Row>> LoadOrganizationsAsync(ReadContext context, CancellationToken cancellationToken)
    {
        var (orgs, fetchedAt) = await ReadOrganizationsInScopeAsync(context, cancellationToken).ConfigureAwait(false);
        var extField = string.IsNullOrWhiteSpace(Options.CustomerExternalReferenceField) ? null : Options.CustomerExternalReferenceField.Trim();

        return
        [
            .. orgs.Select(org =>
            {
                var createdAt = AtlassianJson.Timestamp(org, "created") ?? AtlassianJson.Timestamp(org, "createdDate");
                var updatedAt = AtlassianJson.Timestamp(org, "updated") ?? AtlassianJson.Timestamp(org, "updatedDate") ?? createdAt;

                return Stamp(context, new Row
                {
                    ["organization_id"] = AtlassianJson.String(org, "id"),
                    ["name"] = AtlassianJson.String(org, "name"),
                    ["customer_code"] = ReadOrganizationDetail(org, "customer_code", "code"),
                    ["domain"] = ReadOrganizationDetail(org, "domain", "domains", "email_domain"),
                    ["email"] = ReadOrganizationDetail(org, "email"),
                    ["phone"] = ReadOrganizationDetail(org, "phone", "telephone"),
                    ["description"] = ReadOrganizationDetail(org, "description", "notes"),
                    ["created_at"] = createdAt,
                    ["updated_at"] = updatedAt,
                    ["external_reference"] = extField is not null
                        ? ReadOrganizationDetail(org, extField)
                        : ReadOrganizationDetail(org, "external_reference", "external_id")
                }, updatedAt, fetchedAt);
            })
        ];
    }

    private static string? ReadOrganizationDetail(JsonElement org, params string[] names)
    {
        foreach (var name in names)
        {
            if (AtlassianJson.Property(org, name) is { } direct && ReadableText(direct) is { } directText)
            {
                return directText;
            }
        }

        if (AtlassianJson.Property(org, "details") is { } details)
        {
            if (details.ValueKind == JsonValueKind.Array)
            {
                foreach (var detail in details.EnumerateArray())
                {
                    var detailName = AtlassianJson.String(detail, "name") ?? AtlassianJson.String(detail, "id");
                    if (detailName is not null && names.Any(n => string.Equals(n, detailName, StringComparison.OrdinalIgnoreCase)))
                    {
                        var val = AtlassianJson.Property(detail, "values") ?? AtlassianJson.Property(detail, "value");
                        if (val is { } v && ReadableText(v) is { } text)
                        {
                            return text;
                        }
                    }
                }
            }
            else if (details.ValueKind == JsonValueKind.Object)
            {
                foreach (var name in names)
                {
                    if (AtlassianJson.Property(details, name) is { } nested && ReadableText(nested) is { } nestedText)
                    {
                        return nestedText;
                    }
                }
            }
        }

        return null;
    }

    private async Task<List<Row>> LoadOrganizationUsersAsync(ReadContext context, CancellationToken cancellationToken)
    {
        var (orgs, orgFetchedAt) = await ReadOrganizationsInScopeAsync(context, cancellationToken).ConfigureAwait(false);
        var wantedOrgIds = Keys(context.Query, "organization_id").ToHashSet(StringComparer.OrdinalIgnoreCase);

        var targetOrgs = orgs
            .Select(static o => (Id: AtlassianJson.String(o, "id"), Name: AtlassianJson.String(o, "name")))
            .Where(pair => pair.Id is not null && (wantedOrgIds.Count == 0 || wantedOrgIds.Contains(pair.Id)))
            .Select(static pair => (Id: pair.Id!, pair.Name))
            .ToList();

        if (targetOrgs.Count > Options.MaxFanoutTickets)
        {
            throw new AtlassianRequestException(
                $"Reading organization_users across {targetOrgs.Count} organizations exceeds Jsm:MaxFanoutTickets ({Options.MaxFanoutTickets}); filter by organization_id.");
        }

        var collections = await FanOutAsync(targetOrgs, org => client.TryGetServiceDeskPagedAsync(
            context.Site,
            $"rest/servicedeskapi/organization/{Uri.EscapeDataString(org.Id)}/user",
            null,
            ServiceDeskPageSize,
            reference: true,
            cancellationToken)).ConfigureAwait(false);

        var rows = new List<Row>();
        for (var i = 0; i < targetOrgs.Count; i++)
        {
            var org = targetOrgs[i];
            var users = collections[i];
            foreach (var user in users.Items)
            {
                var accountId = AtlassianJson.String(user, "accountId");
                if (accountId is null)
                {
                    continue;
                }

                rows.Add(Stamp(context, new Row
                {
                    ["organization_user_id"] = $"{org.Id}:{accountId}",
                    ["organization_id"] = org.Id,
                    ["organization_name"] = org.Name,
                    ["user_id"] = accountId,
                    ["user_name"] = AtlassianJson.String(user, "displayName"),
                    ["email"] = AtlassianJson.String(user, "emailAddress"),
                    ["is_active"] = AtlassianJson.Boolean(user, "active")
                }, null, users.Items.Count > 0 ? users.FetchedAt : orgFetchedAt));
            }
        }

        return rows;
    }

    // ---- Request Types --------------------------------------------------------------------------------------

    private async Task<List<Row>> LoadRequestTypesAsync(ReadContext context, CancellationToken cancellationToken)
    {
        var filterValues = Keys(context.Query, "service_desk_id");
        var (desks, _, _) = await ResolveServiceDesksAsync(context, filterValues, cancellationToken).ConfigureAwait(false);
        if (desks.Count == 0)
        {
            return [];
        }

        var perDesk = await FanOutAsync(desks, async sd =>
        {
            var typesTask = client.TryGetServiceDeskPagedAsync(
                context.Site,
                $"rest/servicedeskapi/servicedesk/{Uri.EscapeDataString(sd.ServiceDeskId)}/requesttype",
                null,
                ServiceDeskPageSize,
                reference: true,
                cancellationToken);
            var groupsTask = client.TryGetServiceDeskPagedAsync(
                context.Site,
                $"rest/servicedeskapi/servicedesk/{Uri.EscapeDataString(sd.ServiceDeskId)}/requesttypegroup",
                null,
                ServiceDeskPageSize,
                reference: true,
                cancellationToken);

            await Task.WhenAll(typesTask, groupsTask).ConfigureAwait(false);
            return (Desk: sd, Types: await typesTask.ConfigureAwait(false), Groups: await groupsTask.ConfigureAwait(false));
        }).ConfigureAwait(false);

        var rows = new List<Row>();
        var seen = new HashSet<string>(StringComparer.Ordinal);

        foreach (var (desk, types, groups) in perDesk)
        {
            var groupNames = new Dictionary<string, string>(StringComparer.Ordinal);
            foreach (var g in groups.Items)
            {
                if (AtlassianJson.String(g, "id") is { } gid && AtlassianJson.String(g, "name") is { } gname)
                {
                    groupNames[gid] = gname;
                }
            }

            foreach (var rt in types.Items)
            {
                var id = AtlassianJson.String(rt, "id");
                if (id is null || !seen.Add(id))
                {
                    continue;
                }

                var category = AtlassianJson.Join(
                    AtlassianJson.Array(rt, "groupIds")
                        .Select(AtlassianJson.Text)
                        .OfType<string>()
                        .Select(gid => groupNames.GetValueOrDefault(gid, gid)));

                rows.Add(Stamp(context, new Row
                {
                    ["request_type_id"] = id,
                    ["request_type_name"] = AtlassianJson.String(rt, "name"),
                    ["service_desk_id"] = AtlassianJson.String(rt, "serviceDeskId") ?? desk.ServiceDeskId,
                    ["portal_id"] = AtlassianJson.String(rt, "portalId"),
                    ["issue_type_id"] = AtlassianJson.String(rt, "issueTypeId"),
                    ["description"] = AtlassianJson.String(rt, "description"),
                    ["help_text"] = AtlassianJson.String(rt, "helpText"),
                    ["category"] = category,
                    ["is_active"] = true
                }, null, types.FetchedAt));
            }
        }

        return rows;
    }

    // ---- Groups & Group Memberships -------------------------------------------------------------------------

    private Task<JsmCollection> ReadGroupsAsync(JsmSite site, CancellationToken cancellationToken) =>
        client.GetPlatformPagedAsync(site, "rest/api/3/group/bulk", null, "values", PageSize, reference: true, cancellationToken);

    private async Task<List<Row>> LoadGroupsAsync(ReadContext context, CancellationToken cancellationToken)
    {
        var groups = await ReadGroupsAsync(context.Site, cancellationToken).ConfigureAwait(false);

        return
        [
            .. groups.Items
                .Where(static g => AtlassianJson.String(g, "groupId") is not null)
                .Select(g => Stamp(context, new Row
                {
                    ["group_id"] = AtlassianJson.String(g, "groupId"),
                    ["name"] = AtlassianJson.String(g, "name"),
                    ["description"] = AtlassianJson.String(g, "description"),
                    ["is_active"] = true
                }, null, groups.FetchedAt))
        ];
    }

    private async Task<List<Row>> LoadGroupMembershipsAsync(ReadContext context, CancellationToken cancellationToken)
    {
        var wantedGroups = Keys(context.Query, "group_id").ToHashSet(StringComparer.OrdinalIgnoreCase);
        List<string> groupIds;

        if (wantedGroups.Count > 0)
        {
            groupIds = [.. wantedGroups];
        }
        else
        {
            var groups = await ReadGroupsAsync(context.Site, cancellationToken).ConfigureAwait(false);
            groupIds =
            [
                .. groups.Items
                    .Select(static g => AtlassianJson.String(g, "groupId"))
                    .OfType<string>()
                    .Distinct(StringComparer.Ordinal)
            ];
        }

        if (groupIds.Count > Options.MaxFanoutTickets)
        {
            throw new AtlassianRequestException(
                $"Reading group_memberships across {groupIds.Count} groups exceeds Jsm:MaxFanoutTickets ({Options.MaxFanoutTickets}); filter by group_id.");
        }

        var collections = await FanOutAsync(groupIds, groupId => client.GetPlatformPagedAsync(
            context.Site,
            "rest/api/3/group/member",
            [Param("groupId", groupId), Param("includeInactiveUsers", "true")],
            "values",
            pageSize: 50,
            reference: true,
            cancellationToken)).ConfigureAwait(false);

        var rows = new List<Row>();
        for (var i = 0; i < groupIds.Count; i++)
        {
            var groupId = groupIds[i];
            var members = collections[i];
            foreach (var member in members.Items)
            {
                var accountId = AtlassianJson.String(member, "accountId");
                if (accountId is null)
                {
                    continue;
                }

                rows.Add(Stamp(context, new Row
                {
                    ["membership_id"] = $"{groupId}:{accountId}",
                    ["user_id"] = accountId,
                    ["group_id"] = groupId,
                    ["is_default"] = null,
                    ["is_active"] = AtlassianJson.Boolean(member, "active"),
                    ["created_at"] = null,
                    ["updated_at"] = null
                }, null, members.FetchedAt));
            }
        }

        return rows;
    }

    // ---- Users (with JSM project-permission role & customer organization mapping) ---------------------------

    private sealed record UserRoleDirectory(
        HashSet<string> Admins,
        HashSet<string> Agents,
        HashSet<string> Customers,
        Dictionary<string, string> UserOrganizations,
        IReadOnlyList<JsonElement> PortalCustomers);

    private async Task<UserRoleDirectory> ReadUserRoleDirectoryAsync(
        ReadContext context,
        IReadOnlyList<ServiceDeskInfo> desks,
        CancellationToken cancellationToken)
    {
        var deskKey = string.Join(',', desks.Select(static d => d.ServiceDeskId).Order(StringComparer.Ordinal));
        return await client.CachedAsync(context.Site, $"user-roles|{deskKey}", reference: true, async ct =>
        {
            var admins = new HashSet<string>(StringComparer.Ordinal);
            var agents = new HashSet<string>(StringComparer.Ordinal);
            var customers = new HashSet<string>(StringComparer.Ordinal);
            var userOrgs = new Dictionary<string, string>(StringComparer.Ordinal);
            var portalUsers = new List<JsonElement>();

            if (desks.Count == 0)
            {
                return new UserRoleDirectory(admins, agents, customers, userOrgs, portalUsers);
            }

            foreach (var sd in desks)
            {
                if (sd.LeadAccountId is { } leadId)
                {
                    admins.Add(leadId);
                }
            }

            // 1. Assignable users across service desk projects = verified Service Desk Agents.
            try
            {
                var projectKeys = string.Join(',', desks.Select(static d => d.ProjectKey));
                var assignable = await client.GetPlatformPagedAsync(
                    context.Site,
                    "rest/api/3/user/assignable/multiProjectSearch",
                    [Param("projectKeys", projectKeys)],
                    itemsProperty: null,
                    pageSize: UserPageSize,
                    reference: true,
                    ct).ConfigureAwait(false);

                foreach (var u in assignable.Items)
                {
                    if (AtlassianJson.String(u, "accountId") is { } id)
                    {
                        agents.Add(id);
                    }
                }
            }
            catch (Exception ex) when (ex is AtlassianAuthorizationException or AtlassianRequestException)
            {
                logger.LogDebug(ex, "Assignable user lookup skipped; falling back to project roles.");
            }

            // 2. Project roles (Administrators, Service Desk Team, Service Desk Customers).
            foreach (var sd in desks)
            {
                try
                {
                    var rolesResp = await client.TryGetAsync(
                        context.Site,
                        $"rest/api/3/project/{Uri.EscapeDataString(sd.ProjectId)}/role",
                        null,
                        reference: true,
                        ct).ConfigureAwait(false);
                    if (rolesResp is null || rolesResp.Root.ValueKind != JsonValueKind.Object)
                    {
                        continue;
                    }

                    foreach (var prop in rolesResp.Root.EnumerateObject())
                    {
                        var roleName = prop.Name;
                        var isAdminRole = roleName.Contains("Administrator", StringComparison.OrdinalIgnoreCase);
                        var isTeamRole = !isAdminRole && (roleName.Contains("Service Desk Team", StringComparison.OrdinalIgnoreCase) || roleName.Contains("Agent", StringComparison.OrdinalIgnoreCase));
                        var isCustomerRole = !isAdminRole && !isTeamRole && roleName.Contains("Customer", StringComparison.OrdinalIgnoreCase);
                        if (!isAdminRole && !isTeamRole && !isCustomerRole)
                        {
                            continue;
                        }

                        var roleUrl = AtlassianJson.Text(prop.Value);
                        var roleId = ExtractTrailingSegment(roleUrl);
                        if (roleId is null)
                        {
                            continue;
                        }

                        var detail = await client.TryGetAsync(
                            context.Site,
                            $"rest/api/3/project/{Uri.EscapeDataString(sd.ProjectId)}/role/{Uri.EscapeDataString(roleId)}",
                            null,
                            reference: true,
                            ct).ConfigureAwait(false);
                        if (detail is null)
                        {
                            continue;
                        }

                        var targetSet = isAdminRole ? admins : isTeamRole ? agents : customers;
                        foreach (var actor in AtlassianJson.Array(detail.Root, "actors"))
                        {
                            if (AtlassianJson.String(AtlassianJson.Object(actor, "actorUser"), "accountId") is { } uid)
                            {
                                targetSet.Add(uid);
                            }
                            else if (AtlassianJson.String(AtlassianJson.Object(actor, "actorGroup"), "groupId") is { } gid)
                            {
                                await ExpandRoleGroupAsync(context.Site, gid, targetSet, ct).ConfigureAwait(false);
                            }
                        }
                    }
                }
                catch (AtlassianAuthorizationException)
                {
                    // Non-admin callers may lack project role read access; assignable search still identifies agents.
                }
            }

            // 3. Service desk portal customers.
            var sdCustomers = await FanOutAsync(desks, async sd =>
            {
                try
                {
                    return await client.TryGetServiceDeskPagedAsync(
                        context.Site,
                        $"rest/servicedeskapi/servicedesk/{Uri.EscapeDataString(sd.ServiceDeskId)}/customer",
                        null,
                        ServiceDeskPageSize,
                        reference: true,
                        ct).ConfigureAwait(false);
                }
                catch (AtlassianAuthorizationException)
                {
                    return new JsmCollection([], DateTime.UtcNow);
                }
            }).ConfigureAwait(false);

            foreach (var c in sdCustomers.SelectMany(static col => col.Items))
            {
                if (AtlassianJson.String(c, "accountId") is { } cid)
                {
                    customers.Add(cid);
                    portalUsers.Add(c);
                }
            }

            // 4. Organization memberships -> customer_id (`organization_id`) + customer role.
            try
            {
                var (orgs, _) = await ReadOrganizationsInScopeAsync(context, ct).ConfigureAwait(false);
                var allOrgIds = orgs
                    .Select(static o => AtlassianJson.String(o, "id"))
                    .OfType<string>()
                    .ToList();
                if (allOrgIds.Count > Options.MaxFanoutTickets)
                {
                    logger.LogWarning(
                        "User role directory organization scan capped at {MaxFanoutTickets} of {TotalOrganizations} organizations (Jsm:MaxFanoutTickets); users solely in the remaining organizations will omit organization_id.",
                        Options.MaxFanoutTickets,
                        allOrgIds.Count);
                }

                var orgIds = allOrgIds.Take(Options.MaxFanoutTickets).ToList();

                var orgUsers = await FanOutAsync(orgIds, async orgId =>
                {
                    try
                    {
                        return await client.TryGetServiceDeskPagedAsync(
                            context.Site,
                            $"rest/servicedeskapi/organization/{Uri.EscapeDataString(orgId)}/user",
                            null,
                            ServiceDeskPageSize,
                            reference: true,
                            ct).ConfigureAwait(false);
                    }
                    catch (AtlassianAuthorizationException)
                    {
                        return new JsmCollection([], DateTime.UtcNow);
                    }
                }).ConfigureAwait(false);

                for (var i = 0; i < orgIds.Count; i++)
                {
                    var orgId = orgIds[i];
                    foreach (var u in orgUsers[i].Items)
                    {
                        if (AtlassianJson.String(u, "accountId") is { } uid)
                        {
                            customers.Add(uid);
                            userOrgs.TryAdd(uid, orgId);
                            portalUsers.Add(u);
                        }
                    }
                }
            }
            catch (AtlassianAuthorizationException)
            {
                // Organization listing requires JSM customer scope; degrade gracefully if missing.
            }

            return new UserRoleDirectory(admins, agents, customers, userOrgs, portalUsers);
        }, cancellationToken);
    }

    private async Task ExpandRoleGroupAsync(JsmSite site, string groupId, HashSet<string> targetSet, CancellationToken ct)
    {
        try
        {
            var members = await client.GetPlatformPagedAsync(
                site,
                "rest/api/3/group/member",
                [Param("groupId", groupId), Param("includeInactiveUsers", "true")],
                "values",
                pageSize: 50,
                reference: true,
                ct).ConfigureAwait(false);

            foreach (var m in members.Items)
            {
                if (AtlassianJson.String(m, "accountId") is { } uid)
                {
                    targetSet.Add(uid);
                }
            }
        }
        catch (Exception ex) when (ex is AtlassianAuthorizationException or AtlassianRequestException)
        {
            // Group member expansion requires Jira Admin permission.
        }
    }

    private async Task<List<Row>> LoadUsersAsync(ReadContext context, CancellationToken cancellationToken)
    {
        var (desks, _, _) = await ResolveServiceDesksAsync(context, null, cancellationToken).ConfigureAwait(false);
        var directoryTask = ReadUserRoleDirectoryAsync(context, desks, cancellationToken);

        var accountIds = Keys(context.Query, "user_id");
        IReadOnlyList<JsonElement> platformUsers;
        DateTime fetchedAt;

        if (accountIds.Count is > 0 and <= 200)
        {
            var chunks = await FanOutAsync(accountIds.Chunk(50), chunk => client.GetPlatformPagedAsync(
                context.Site,
                "rest/api/3/user/bulk",
                [.. chunk.Select(id => Param("accountId", id))],
                "values",
                pageSize: 50,
                reference: true,
                cancellationToken)).ConfigureAwait(false);

            platformUsers = [.. chunks.SelectMany(static chunk => chunk.Items)];
            fetchedAt = chunks.Count > 0 ? chunks.Min(static chunk => chunk.FetchedAt) : DateTime.UtcNow;
        }
        else
        {
            var all = await client.GetPlatformPagedAsync(context.Site, "rest/api/3/users/search", null, null, UserPageSize, reference: true, cancellationToken)
                .ConfigureAwait(false);
            platformUsers = all.Items;
            fetchedAt = all.FetchedAt;
        }

        var directory = await directoryTask.ConfigureAwait(false);

        var byId = new Dictionary<string, JsonElement>(StringComparer.Ordinal);
        foreach (var u in platformUsers)
        {
            if (AtlassianJson.String(u, "accountId") is { } id)
            {
                byId.TryAdd(id, u);
            }
        }

        if (accountIds.Count == 0)
        {
            foreach (var u in directory.PortalCustomers)
            {
                if (AtlassianJson.String(u, "accountId") is { } id)
                {
                    byId.TryAdd(id, u);
                }
            }
        }

        return
        [
            .. byId.Select(pair =>
            {
                var (accountId, user) = pair;
                var accountType = AtlassianJson.String(user, "accountType");
                var cssRole = ResolveCssRole(accountId, accountType, directory);
                directory.UserOrganizations.TryGetValue(accountId, out var orgId);

                return Stamp(context, new Row
                {
                    ["user_id"] = accountId,
                    ["user_name"] = AtlassianJson.String(user, "displayName"),
                    ["email"] = AtlassianJson.String(user, "emailAddress"),
                    ["phone"] = null,
                    ["account_type"] = accountType,
                    ["css_role"] = cssRole,
                    ["organization_id"] = orgId,
                    ["is_active"] = AtlassianJson.Boolean(user, "active"),
                    ["timezone"] = AtlassianJson.String(user, "timeZone"),
                    ["locale"] = AtlassianJson.String(user, "locale"),
                    ["created_at"] = null,
                    ["updated_at"] = null
                }, null, fetchedAt);
            })
        ];
    }

    internal static string ResolveCssRole(string accountId, string? accountType, bool isAdmin, bool isAgent, bool isPortalCustomer)
    {
        if (isAdmin)
        {
            return "admin";
        }

        if (isAgent)
        {
            return "agent";
        }

        if (isPortalCustomer || string.Equals(accountType, "customer", StringComparison.OrdinalIgnoreCase))
        {
            return "customer";
        }

        return "other";
    }

    private static string ResolveCssRole(string accountId, string? accountType, UserRoleDirectory directory) =>
        ResolveCssRole(
            accountId,
            accountType,
            directory.Admins.Contains(accountId),
            directory.Agents.Contains(accountId),
            directory.Customers.Contains(accountId));

    // ---- Statuses & Custom Fields ---------------------------------------------------------------------------

    private sealed record StatusCatalog(
        IReadOnlyDictionary<string, (string? Name, string? CategoryKey)> ById,
        IReadOnlyDictionary<string, string?> CategoryByName)
    {
        public static readonly StatusCatalog Empty = new(
            new Dictionary<string, (string? Name, string? CategoryKey)>(StringComparer.OrdinalIgnoreCase),
            new Dictionary<string, string?>(StringComparer.OrdinalIgnoreCase));

        public string? ResolveCssStatus(string? statusId, string? statusName, IReadOnlySet<string> closedStatuses)
        {
            string? categoryKey = null;
            var resolvedName = statusName;
            if (!string.IsNullOrWhiteSpace(statusId) && ById.TryGetValue(statusId.Trim(), out var byId))
            {
                categoryKey = byId.CategoryKey;
                resolvedName ??= byId.Name;
            }
            else if (!string.IsNullOrWhiteSpace(statusName))
            {
                CategoryByName.TryGetValue(statusName.Trim(), out categoryKey);
            }

            return NormalizeStatus(resolvedName, categoryKey, closedStatuses);
        }
    }

    private Task<StatusCatalog> ReadStatusCatalogAsync(JsmSite site, CancellationToken cancellationToken) =>
        client.CachedAsync(site, "status-catalog", reference: true, async ct =>
        {
            var response = await client.TryGetAsync(site, "rest/api/3/status", null, reference: true, ct).ConfigureAwait(false);
            if (response is null || response.Root.ValueKind != JsonValueKind.Array)
            {
                return StatusCatalog.Empty;
            }

            var byId = new Dictionary<string, (string? Name, string? CategoryKey)>(StringComparer.OrdinalIgnoreCase);
            var byName = new Dictionary<string, string?>(StringComparer.OrdinalIgnoreCase);
            foreach (var status in response.Root.EnumerateArray())
            {
                var id = AtlassianJson.String(status, "id");
                var name = AtlassianJson.String(status, "name");
                var categoryKey = AtlassianJson.String(AtlassianJson.Object(status, "statusCategory"), "key");
                if (id is not null)
                {
                    byId[id] = (name, categoryKey);
                }

                if (name is not null)
                {
                    byName.TryAdd(name, categoryKey);
                }
            }

            return new StatusCatalog(byId, byName);
        }, cancellationToken);

    private async Task<List<Row>> LoadStatusesAsync(ReadContext context, CancellationToken cancellationToken)
    {
        var response = await client.GetAsync(context.Site, "rest/api/3/status", null, reference: true, cancellationToken).ConfigureAwait(false);
        var elements = response.Root.ValueKind == JsonValueKind.Array ? response.Root.EnumerateArray().ToList() : [];

        return
        [
            .. elements.Select(status =>
            {
                var name = AtlassianJson.String(status, "name");
                var category = AtlassianJson.Object(status, "statusCategory");
                var categoryKey = AtlassianJson.String(category, "key");
                var scope = AtlassianJson.Object(status, "scope");

                return Stamp(context, new Row
                {
                    ["status_id"] = AtlassianJson.String(status, "id"),
                    ["name"] = name,
                    ["css_status"] = NormalizeStatus(name, categoryKey, context.ClosedStatuses),
                    ["description"] = AtlassianJson.String(status, "description"),
                    ["status_category_id"] = AtlassianJson.String(category, "id"),
                    ["status_category_key"] = categoryKey,
                    ["status_category_name"] = AtlassianJson.String(category, "name"),
                    ["scope_type"] = AtlassianJson.String(scope, "type"),
                    ["scope_project_id"] = AtlassianJson.String(AtlassianJson.Object(scope, "project"), "id")
                }, null, response.FetchedAt);
            })
        ];
    }

    private async Task<List<Row>> LoadCustomFieldsAsync(ReadContext context, CancellationToken cancellationToken)
    {
        var catalog = await ReadFieldCatalogAsync(context.Site, cancellationToken).ConfigureAwait(false);
        var exposed = ExposedCustomFields(catalog).Select(static f => f.Id).ToHashSet(StringComparer.OrdinalIgnoreCase);

        return
        [
            .. catalog.Fields.Select(field => Stamp(context, new Row
            {
                ["field_id"] = field.Id,
                ["field_key"] = field.Key,
                ["field_name"] = field.Name,
                ["custom"] = field.Custom,
                ["field_type"] = field.SchemaType,
                ["items_type"] = field.ItemsType,
                ["searchable"] = field.Searchable,
                ["navigable"] = field.Navigable,
                ["orderable"] = field.Orderable,
                ["custom_type"] = field.CustomType,
                ["custom_id"] = field.CustomId,
                ["clause_names"] = AtlassianJson.Join(field.ClauseNames),
                ["ticket_column"] = exposed.Contains(field.Id) ? field.Id.ToLowerInvariant() : null
            }, null, catalog.FetchedAt))
        ];
    }

    private static string? ExtractTrailingSegment(string? url)
    {
        if (string.IsNullOrWhiteSpace(url))
        {
            return null;
        }

        var trimmed = url.TrimEnd('/');
        var slash = trimmed.LastIndexOf('/');
        return slash >= 0 && slash + 1 < trimmed.Length ? trimmed[(slash + 1)..] : null;
    }
}
