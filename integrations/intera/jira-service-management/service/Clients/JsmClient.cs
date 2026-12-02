using Intera.Common.Infrastructure.Atlassian;
using Intera.Common.Infrastructure.Caching;
using Intera.Common.Infrastructure.Http;
using Intera.JiraServiceManagement.Api.Options;
using Microsoft.Extensions.Options;
using System.Collections.Concurrent;
using System.Globalization;
using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;

namespace Intera.JiraServiceManagement.Api.Clients;

public sealed record JsmSite(string Id, string Url, string? Name, IReadOnlyList<string> Scopes, bool DirectSiteUrl = false);

public sealed record JsmResponse(JsonElement Root, DateTime FetchedAt);

public sealed record JsmCollection(IReadOnlyList<JsonElement> Items, DateTime FetchedAt);

/// <summary>
/// Dual-auth HTTP client for Jira Service Management Cloud (<c>/rest/servicedeskapi/*</c> and <c>/rest/api/3/*</c>),
/// supporting both Atlassian OAuth 2.0 (3LO) through <c>api.atlassian.com/ex/jira/{cloudId}</c> and Basic API-token
/// authentication directly against <c>Jsm:SiteUrl</c>.
/// </summary>
public sealed class JsmClient(
    IOptionsMonitor<JsmOptions> options,
    AtlassianTokenService<JsmOptions> tokens,
    CoalescingResponseCache cache,
    IHttpClientFactory httpClientFactory,
    ILogger<JsmClient> logger)
{
    private const int MaxRateLimitRetries = 4;

    private static readonly TimeSpan SitesLifetime = TimeSpan.FromMinutes(5);

    private readonly ConcurrentDictionary<string, SemaphoreSlim> gates = new(StringComparer.OrdinalIgnoreCase);

    private JsmOptions Options => options.CurrentValue;

    public Task<IReadOnlyList<JsmSite>> GetSitesAsync(CancellationToken cancellationToken)
    {
        if (Options.UseBasicAuth)
        {
            if (!Options.HasBasicAuth)
            {
                throw NotConfigured();
            }

            var siteUri = HttpsUriValidator.RequireHttpsOrLoopback(Options.SiteUrl.Trim(), "Jsm:SiteUrl");
            var cleanUrl = siteUri.AbsoluteUri.TrimEnd('/');
            IReadOnlyList<JsmSite> single = [new JsmSite(siteUri.Host.ToLowerInvariant(), cleanUrl, siteUri.Host, ["basic"], DirectSiteUrl: true)];
            return Task.FromResult(single);
        }

        if (!Options.HasOAuthClient)
        {
            throw NotConfigured();
        }

        return cache.GetOrAddAsync<IReadOnlyList<JsmSite>>(
            $"sites|{tokens.GrantVersion}",
            SitesLifetime,
            async ct =>
            {
                var accessibleResourcesUri = HttpsUriValidator.RequireHttpsOrLoopback(Options.AccessibleResourcesUrl, "Jsm:AccessibleResourcesUrl");
                var response = await SendAsync(HttpMethod.Get, accessibleResourcesUri.AbsoluteUri, null, siteId: null, isServiceDeskApi: false, ct).ConfigureAwait(false);
                var sites = new List<JsmSite>();

                var resources = response.Root.ValueKind == JsonValueKind.Array ? response.Root.EnumerateArray().ToList() : [];
                foreach (var resource in resources)
                {
                    var id = AtlassianJson.String(resource, "id");
                    var url = AtlassianJson.String(resource, "url");
                    var scopes = AtlassianJson.Array(resource, "scopes").Select(AtlassianJson.Text).OfType<string>().ToList();

                    if (id is null || url is null
                        || !scopes.Any(static s => s.Contains("jira", StringComparison.OrdinalIgnoreCase) || s.Contains("servicedesk", StringComparison.OrdinalIgnoreCase))
                        || sites.Any(site => string.Equals(site.Id, id, StringComparison.OrdinalIgnoreCase)))
                    {
                        continue;
                    }

                    sites.Add(new JsmSite(id, url.TrimEnd('/'), AtlassianJson.String(resource, "name"), scopes));
                }

                return sites;
            },
            cancellationToken);
    }

    public async Task<JsmSite> ResolveSiteAsync(string? requestedSite, CancellationToken cancellationToken)
    {
        var sites = await GetSitesAsync(cancellationToken).ConfigureAwait(false);

        var wanted = !string.IsNullOrWhiteSpace(requestedSite) ? requestedSite.Trim()
            : !string.IsNullOrWhiteSpace(Options.SiteUrl) ? Options.SiteUrl.Trim()
            : null;

        if (sites.Count == 0)
        {
            throw new AtlassianAuthorizationException(
                "The Atlassian grant covers no Jira / Jira Service Management site. Authorise again (GET /oauth/authorize-url) and select the site on the consent page.");
        }

        if (wanted is not null)
        {
            var normalised = wanted.TrimEnd('/');
            return sites.FirstOrDefault(site =>
                       string.Equals(site.Id, normalised, StringComparison.OrdinalIgnoreCase)
                       || string.Equals(site.Url, normalised, StringComparison.OrdinalIgnoreCase)
                       || string.Equals(HostOf(site.Url), HostOf(normalised), StringComparison.OrdinalIgnoreCase))
                ?? throw new AtlassianRequestException(
                    $"Jira site '{wanted}' is not covered by this deployment's configuration. Covered: {Describe(sites)}.");
        }

        if (sites.Count > 1)
        {
            throw new AtlassianRequestException(
                $"This deployment's Atlassian grant covers several Jira sites; name one in the connection (siteUrl) or in Jsm:SiteUrl. Covered: {Describe(sites)}.");
        }

        return sites[0];
    }

    public Task<JsmResponse> GetAsync(
        JsmSite site,
        string path,
        IReadOnlyList<KeyValuePair<string, string>>? query,
        bool reference,
        CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(site);

        var url = BuildUrl(site, path, query);
        var isServiceDesk = IsServiceDeskPath(path);
        return cache.GetOrAddAsync(
            $"get|{AuthCacheKey()}|{url}",
            Lifetime(reference),
            ct => SendAsync(HttpMethod.Get, url, null, site.Id, isServiceDesk, ct),
            cancellationToken);
    }

    public async Task<JsmResponse?> TryGetAsync(
        JsmSite site,
        string path,
        IReadOnlyList<KeyValuePair<string, string>>? query,
        bool reference,
        CancellationToken cancellationToken)
    {
        try
        {
            return await GetAsync(site, path, query, reference, cancellationToken).ConfigureAwait(false);
        }
        catch (AtlassianRequestException ex) when (ex.StatusCode == HttpStatusCode.NotFound)
        {
            return null;
        }
    }

    public Task<JsmResponse> PostAsync(JsmSite site, string path, object body, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(site);
        return SendAsync(HttpMethod.Post, BuildUrl(site, path, null), body, site.Id, IsServiceDeskPath(path), cancellationToken);
    }

    public Task<T> CachedAsync<T>(JsmSite site, string key, bool reference, Func<CancellationToken, Task<T>> load, CancellationToken cancellationToken)
        where T : class =>
        cache.GetOrAddAsync($"composite|{AuthCacheKey()}|{site.Id}|{key}", Lifetime(reference), load, cancellationToken);

    public Task<JsmCollection> GetPlatformPagedAsync(
        JsmSite site,
        string path,
        IReadOnlyList<KeyValuePair<string, string>>? query,
        string? itemsProperty,
        int pageSize,
        bool reference,
        CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(site);

        var baseUrl = BuildUrl(site, path, query);
        return cache.GetOrAddAsync(
            $"paged-v3|{AuthCacheKey()}|{pageSize}|{itemsProperty}|{baseUrl}",
            Lifetime(reference),
            ct => ReadPlatformPagesAsync(site, path, query, itemsProperty, pageSize, ct),
            cancellationToken);
    }

    public Task<JsmCollection> GetServiceDeskPagedAsync(
        JsmSite site,
        string path,
        IReadOnlyList<KeyValuePair<string, string>>? query,
        int pageSize,
        bool reference,
        CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(site);

        var capped = Math.Clamp(pageSize, 1, 50);
        var baseUrl = BuildUrl(site, path, query);
        return cache.GetOrAddAsync(
            $"paged-sd|{AuthCacheKey()}|{capped}|{baseUrl}",
            Lifetime(reference),
            ct => ReadServiceDeskPagesAsync(site, path, query, capped, ct),
            cancellationToken);
    }

    public async Task<JsmCollection> TryGetServiceDeskPagedAsync(
        JsmSite site,
        string path,
        IReadOnlyList<KeyValuePair<string, string>>? query,
        int pageSize,
        bool reference,
        CancellationToken cancellationToken)
    {
        try
        {
            return await GetServiceDeskPagedAsync(site, path, query, pageSize, reference, cancellationToken).ConfigureAwait(false);
        }
        catch (AtlassianRequestException ex) when (ex.StatusCode == HttpStatusCode.NotFound)
        {
            return new JsmCollection([], DateTime.UtcNow);
        }
    }

    public Task<JsmCollection> SearchIssuesAsync(
        JsmSite site,
        string jql,
        IReadOnlyList<string> fields,
        IReadOnlyList<string>? properties,
        CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(site);

        var orderedFields = fields.Distinct(StringComparer.Ordinal).Order(StringComparer.Ordinal).ToList();
        var orderedProps = (properties ?? []).Distinct(StringComparer.Ordinal).Order(StringComparer.Ordinal).ToList();
        return cache.GetOrAddAsync(
            $"search|{AuthCacheKey()}|{site.Id}|{jql}|{string.Join(',', orderedFields)}|{string.Join(',', orderedProps)}",
            Lifetime(reference: false),
            ct => SearchPagesAsync(site, jql, orderedFields, orderedProps, ct),
            cancellationToken);
    }

    public Task<JsmResponse> GetRawAsync(JsmSite site, string path, IReadOnlyList<KeyValuePair<string, string>> query, CancellationToken cancellationToken) =>
        SendAsync(HttpMethod.Get, BuildUrl(site, path, query), null, site.Id, IsServiceDeskPath(path), cancellationToken);

    private async Task<JsmCollection> SearchPagesAsync(
        JsmSite site,
        string jql,
        IReadOnlyList<string> fields,
        IReadOnlyList<string> properties,
        CancellationToken cancellationToken)
    {
        var items = new List<JsonElement>();
        DateTime? fetchedAt = null;
        string? nextPageToken = null;

        do
        {
            var body = new Dictionary<string, object?>
            {
                ["jql"] = jql,
                ["fields"] = fields,
                ["maxResults"] = Math.Clamp(Options.SearchPageSize, 1, 5000)
            };

            if (properties.Count > 0)
            {
                body["properties"] = properties;
            }

            if (nextPageToken is not null)
            {
                body["nextPageToken"] = nextPageToken;
            }

            var response = await SendAsync(HttpMethod.Post, BuildUrl(site, "rest/api/3/search/jql", null), body, site.Id, isServiceDeskApi: false, cancellationToken)
                .ConfigureAwait(false);
            fetchedAt ??= response.FetchedAt;

            items.AddRange(AtlassianJson.Array(response.Root, "issues"));
            if (items.Count > Options.MaxTicketsPerRead)
            {
                throw new AtlassianRequestException(
                    $"This read would return more than {Options.MaxTicketsPerRead} tickets (Jsm:MaxTicketsPerRead). Narrow it — a date range, a service desk, or the instance's JQL scope.");
            }

            nextPageToken = AtlassianJson.String(response.Root, "nextPageToken");
            if (AtlassianJson.Boolean(response.Root, "isLast") == true)
            {
                nextPageToken = null;
            }
        }
        while (nextPageToken is not null);

        return new JsmCollection(items, fetchedAt ?? DateTime.UtcNow);
    }

    private async Task<JsmCollection> ReadPlatformPagesAsync(
        JsmSite site,
        string path,
        IReadOnlyList<KeyValuePair<string, string>>? query,
        string? itemsProperty,
        int pageSize,
        CancellationToken cancellationToken)
    {
        var items = new List<JsonElement>();
        DateTime? fetchedAt = null;

        for (var startAt = 0; ;)
        {
            var pageQuery = new List<KeyValuePair<string, string>>(query ?? [])
            {
                new("startAt", startAt.ToString(CultureInfo.InvariantCulture)),
                new("maxResults", pageSize.ToString(CultureInfo.InvariantCulture))
            };

            var response = await SendAsync(HttpMethod.Get, BuildUrl(site, path, pageQuery), null, site.Id, IsServiceDeskPath(path), cancellationToken).ConfigureAwait(false);
            fetchedAt ??= response.FetchedAt;

            var page = itemsProperty is null
                ? response.Root.ValueKind == JsonValueKind.Array ? [.. response.Root.EnumerateArray()] : new List<JsonElement>()
                : AtlassianJson.Array(response.Root, itemsProperty).ToList();
            items.AddRange(page);
            startAt += page.Count;

            if (items.Count > Options.MaxRecordsPerList)
            {
                throw new AtlassianRequestException(
                    $"Reading {path} would return more than {Options.MaxRecordsPerList} records (Jsm:MaxRecordsPerList).");
            }

            var isLast = itemsProperty is null ? null : AtlassianJson.Boolean(response.Root, "isLast");
            var total = itemsProperty is null ? null : AtlassianJson.Long(response.Root, "total");

            var last = isLast is { } flag ? flag
                : total is { } count ? startAt >= count
                : page.Count == 0;

            if (last || page.Count == 0)
            {
                break;
            }
        }

        return new JsmCollection(items, fetchedAt ?? DateTime.UtcNow);
    }

    private async Task<JsmCollection> ReadServiceDeskPagesAsync(
        JsmSite site,
        string path,
        IReadOnlyList<KeyValuePair<string, string>>? query,
        int pageSize,
        CancellationToken cancellationToken)
    {
        var items = new List<JsonElement>();
        DateTime? fetchedAt = null;

        for (var start = 0; ;)
        {
            var pageQuery = new List<KeyValuePair<string, string>>(query ?? [])
            {
                new("start", start.ToString(CultureInfo.InvariantCulture)),
                new("limit", pageSize.ToString(CultureInfo.InvariantCulture))
            };

            var response = await SendAsync(HttpMethod.Get, BuildUrl(site, path, pageQuery), null, site.Id, isServiceDeskApi: true, cancellationToken).ConfigureAwait(false);
            fetchedAt ??= response.FetchedAt;

            var page = AtlassianJson.Array(response.Root, "values").ToList();
            items.AddRange(page);
            start += page.Count;

            if (items.Count > Options.MaxRecordsPerList)
            {
                throw new AtlassianRequestException(
                    $"Reading {path} would return more than {Options.MaxRecordsPerList} records (Jsm:MaxRecordsPerList).");
            }

            var isLast = AtlassianJson.Boolean(response.Root, "isLastPage") ?? AtlassianJson.Boolean(response.Root, "isLast");
            if (isLast == true || page.Count == 0)
            {
                break;
            }
        }

        return new JsmCollection(items, fetchedAt ?? DateTime.UtcNow);
    }

    private async Task<JsmResponse> SendAsync(
        HttpMethod method,
        string url,
        object? body,
        string? siteId,
        bool isServiceDeskApi,
        CancellationToken cancellationToken)
    {
        var gate = gates.GetOrAdd(siteId ?? string.Empty, _ => new SemaphoreSlim(Math.Clamp(Options.MaxParallelRequests, 1, 16)));
        await gate.WaitAsync(cancellationToken).ConfigureAwait(false);
        try
        {
            var useBasic = Options.UseBasicAuth;
            if (useBasic ? !Options.HasBasicAuth : !Options.HasOAuthClient)
            {
                throw NotConfigured();
            }

            var authValue = useBasic
                ? Convert.ToBase64String(Encoding.UTF8.GetBytes($"{Options.Email.Trim()}:{Options.ApiToken.Trim()}"))
                : await tokens.GetAccessTokenAsync(cancellationToken).ConfigureAwait(false);

            var refreshed = false;
            var connectionRetried = false;
            var rateLimitRetries = 0;

            while (true)
            {
                using var request = new HttpRequestMessage(method, url);
                request.Headers.Authorization = new AuthenticationHeaderValue(useBasic ? "Basic" : "Bearer", authValue);
                request.Headers.Accept.Add(new MediaTypeWithQualityHeaderValue("application/json"));
                if (isServiceDeskApi)
                {
                    request.Headers.TryAddWithoutValidation("X-ExperimentalApi", "opt-in");
                }

                if (body is not null)
                {
                    request.Content = JsonContent.Create(body);
                }

                HttpResponseMessage sent;
                try
                {
                    sent = await httpClientFactory.CreateClient(JsmOptions.ClientName)
                        .SendAsync(request, HttpCompletionOption.ResponseContentRead, cancellationToken).ConfigureAwait(false);
                }
                catch (HttpRequestException exception) when (!connectionRetried && !cancellationToken.IsCancellationRequested)
                {
                    logger.LogWarning(exception, "The connection to Jira Service Management failed for {Url}; retrying once.", url);
                    connectionRetried = true;
                    await Task.Delay(TimeSpan.FromMilliseconds(500), cancellationToken).ConfigureAwait(false);
                    continue;
                }

                using var response = sent;
                var fetchedAt = DateTime.UtcNow;
                var text = await response.Content.ReadAsStringAsync(cancellationToken).ConfigureAwait(false);

                if (response.IsSuccessStatusCode)
                {
                    return new JsmResponse(Parse(text, url), fetchedAt);
                }

                if (response.StatusCode == HttpStatusCode.Unauthorized
                    && !useBasic
                    && !refreshed
                    && !IsScopeMismatch(text))
                {
                    refreshed = true;
                    if (await tokens.TryRefreshAfterRejectionAsync(authValue, cancellationToken).ConfigureAwait(false) is { } replacement)
                    {
                        logger.LogInformation("Atlassian refused the access token for {Url}; retrying with refreshed token.", url);
                        authValue = replacement;
                        continue;
                    }
                }

                if (response.StatusCode is HttpStatusCode.TooManyRequests or HttpStatusCode.ServiceUnavailable)
                {
                    var reason = response.Headers.TryGetValues("RateLimit-Reason", out var values) ? values.FirstOrDefault() : null;
                    var retryAfter = ReadRetryAfter(response);
                    var wait = retryAfter ?? Backoff(rateLimitRetries);

                    if (rateLimitRetries < MaxRateLimitRetries && wait <= TimeSpan.FromSeconds(Options.MaxRetryAfterSeconds))
                    {
                        rateLimitRetries++;
                        logger.LogWarning(
                            "Jira Service Management answered {Status} ({Reason}) on {Url}; waiting {Seconds:0.0} s.",
                            (int)response.StatusCode, reason ?? "no reason given", url, wait.TotalSeconds);
                        await Task.Delay(wait, cancellationToken).ConfigureAwait(false);
                        continue;
                    }

                    if (response.StatusCode == HttpStatusCode.TooManyRequests)
                    {
                        throw new AtlassianRateLimitException(
                            $"Jira Service Management rate limit ({reason ?? "unspecified"}) is exceeded; retry in {wait.TotalSeconds:0} s.",
                            wait);
                    }
                }

                throw Translate(response.StatusCode, text, url, useBasic);
            }
        }
        finally
        {
            gate.Release();
        }
    }

    private string BuildUrl(JsmSite site, string path, IReadOnlyList<KeyValuePair<string, string>>? query)
    {
        string baseUrl;
        if (site.DirectSiteUrl)
        {
            var siteUri = HttpsUriValidator.RequireHttpsOrLoopback(site.Url, "Jsm:SiteUrl");
            baseUrl = $"{siteUri.AbsoluteUri.TrimEnd('/')}/{path.TrimStart('/')}";
        }
        else
        {
            var gatewayUri = HttpsUriValidator.RequireHttpsOrLoopback(Options.ApiGatewayUrl, "Jsm:ApiGatewayUrl");
            baseUrl = $"{gatewayUri.AbsoluteUri.TrimEnd('/')}/ex/jira/{Uri.EscapeDataString(site.Id)}/{path.TrimStart('/')}";
        }

        if (query is null || query.Count == 0)
        {
            return baseUrl;
        }

        var parameters = query
            .Where(static pair => !string.IsNullOrEmpty(pair.Value))
            .Select((pair, index) => (pair, index))
            .OrderBy(static item => item.pair.Key, StringComparer.Ordinal)
            .ThenBy(static item => item.index)
            .Select(static item => $"{Uri.EscapeDataString(item.pair.Key)}={Uri.EscapeDataString(item.pair.Value)}");

        var text = string.Join("&", parameters);
        return text.Length == 0 ? baseUrl : $"{baseUrl}?{text}";
    }

    private TimeSpan Lifetime(bool reference) =>
        TimeSpan.FromSeconds(reference ? Options.ReferenceCacheSeconds : Options.CacheSeconds);

    private string AuthCacheKey()
    {
        if (!Options.UseBasicAuth)
        {
            return $"oauth:{tokens.GrantVersion}";
        }

        var fingerprint = SHA256.HashData(Encoding.UTF8.GetBytes($"{Options.SiteUrl.Trim()}|{Options.Email.Trim()}|{Options.ApiToken.Trim()}"));
        return $"basic:{Convert.ToHexString(fingerprint.AsSpan(0, 8))}";
    }

    private static bool IsScopeMismatch(string body) =>
        body.Contains("scope does not match", StringComparison.OrdinalIgnoreCase);

    private static bool IsServiceDeskPath(string path) =>
        path.TrimStart('/').StartsWith("rest/servicedeskapi", StringComparison.OrdinalIgnoreCase);

    private static AtlassianAuthorizationException NotConfigured() =>
        new("Jira Service Management credentials are not configured. Set either Basic authentication (Jsm:SiteUrl, Jsm:Email, Jsm:ApiToken) or Atlassian OAuth 2.0 (Jsm:ClientId, Jsm:ClientSecret) in Container Settings.");

    private static TimeSpan Backoff(int attempt) =>
        TimeSpan.FromSeconds(Math.Pow(2, attempt + 1) * (0.7 + (Random.Shared.NextDouble() * 0.6)));

    private static TimeSpan? ReadRetryAfter(HttpResponseMessage response)
    {
        if (response.Headers.RetryAfter?.Delta is { } delta)
        {
            return delta;
        }

        if (response.Headers.RetryAfter?.Date is { } date)
        {
            var wait = date - DateTimeOffset.UtcNow;
            return wait > TimeSpan.Zero ? wait : TimeSpan.Zero;
        }

        return null;
    }

    private static JsonElement Parse(string body, string url)
    {
        if (string.IsNullOrWhiteSpace(body))
        {
            using var empty = JsonDocument.Parse("{}");
            return empty.RootElement.Clone();
        }

        try
        {
            using var document = JsonDocument.Parse(body);
            return document.RootElement.Clone();
        }
        catch (JsonException exception)
        {
            throw new AtlassianUpstreamException(
                $"Jira Service Management answered {new Uri(url).AbsolutePath} with invalid JSON: {exception.Message}");
        }
    }

    internal static Exception Translate(HttpStatusCode status, string body, string url, bool useBasic)
    {
        var detail = DescribeError(body);
        var path = new Uri(url).AbsolutePath;

        return status switch
        {
            HttpStatusCode.Unauthorized when useBasic => new AtlassianAuthorizationException(
                $"Jira Service Management refused Basic authentication for {path} ({detail}). Check Jsm:Email and Jsm:ApiToken."),
            HttpStatusCode.Unauthorized => new AtlassianAuthorizationException(
                $"Jira Service Management refused this deployment's OAuth grant for {path} even after a refresh ({detail}). The grant may lack a required scope (Jsm:Scopes) — authorise again: GET /oauth/authorize-url."),
            HttpStatusCode.Forbidden when useBasic => new AtlassianAuthorizationException(
                $"Jira Service Management refused {path} ({detail}). The API token's user has no access to this resource."),
            HttpStatusCode.Forbidden => new AtlassianAuthorizationException(
                $"Jira Service Management refused {path} ({detail}). The authenticated account lacks the required Jira/Service Desk permission, or the OAuth grant lacks the scope."),
            HttpStatusCode.BadRequest or HttpStatusCode.NotFound => new AtlassianRequestException(
                $"Jira Service Management refused {path} ({(int)status}): {detail}",
                status),
            _ => new AtlassianUpstreamException($"Jira Service Management answered {(int)status} for {path}: {detail}")
        };
    }

    internal static string DescribeError(string body)
    {
        if (string.IsNullOrWhiteSpace(body))
        {
            return "no details";
        }

        try
        {
            using var document = JsonDocument.Parse(body);
            var root = document.RootElement;
            var parts = new List<string>();

            parts.AddRange(AtlassianJson.Array(root, "errorMessages").Select(AtlassianJson.Text).OfType<string>());

            if (AtlassianJson.Object(root, "errors") is { } errors)
            {
                parts.AddRange(errors.EnumerateObject()
                    .Select(static error => AtlassianJson.Text(error.Value) is { } message ? $"{error.Name}: {message}" : null)
                    .OfType<string>());
            }

            if (AtlassianJson.String(root, "errorMessage") is { } jsmError)
            {
                parts.Add(jsmError);
            }

            if (AtlassianJson.String(root, "message") is { } message)
            {
                parts.Add(message);
            }

            if (parts.Count > 0)
            {
                return string.Join("; ", parts.Distinct(StringComparer.Ordinal));
            }
        }
        catch (JsonException)
        {
            // Non-JSON upstream error body.
        }

        var trimmed = body.Trim();
        return trimmed.Length <= 300 ? trimmed : $"{trimmed[..300]}…";
    }

    private static string HostOf(string url) =>
        Uri.TryCreate(url.Contains("://", StringComparison.Ordinal) ? url : $"https://{url}", UriKind.Absolute, out var uri) ? uri.Host : url;

    private static string Describe(IEnumerable<JsmSite> sites) =>
        string.Join(", ", sites.Select(static site => $"{site.Name} ({site.Url}, {site.Id})"));
}
