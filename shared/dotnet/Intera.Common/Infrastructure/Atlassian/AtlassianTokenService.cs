using Intera.Common.Infrastructure.Http;
using Intera.Common.Infrastructure.OAuth;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Options;
using System.Collections.Concurrent;
using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Security.Cryptography;
using System.Text.Json;
using System.Text.Json.Serialization;

namespace Intera.Common.Infrastructure.Atlassian;

/// <summary>Common Atlassian OAuth 2.0 (3LO) options contract shared by Jira and Jira Service Management.</summary>
public interface IAtlassianOAuthOptions
{
    string SectionPrefix { get; }
    string AuthorizeUrl { get; }
    string TokenUrl { get; }
    string ClientId { get; }
    string ClientSecret { get; }
    string RedirectUri { get; }
    string Scopes { get; }
    string ProviderName { get; }
    int AccessTokenRefreshSkewSeconds { get; }
    int RefreshTokenKeepAliveDays { get; }
    string HttpClientName { get; }
}

public sealed record AtlassianOAuthStatus(
    bool Configured,
    bool HasAccessToken,
    bool HasRefreshToken,
    DateTimeOffset? AccessTokenExpiresAt,
    DateTimeOffset? UpdatedAt,
    string? Scope,
    string RedirectUri,
    string? RedirectUriSource,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] string? AuthMode = null);

/// <summary>
/// Manages an Atlassian OAuth 2.0 (3LO) authorization-code grant with single-use CSRF state,
/// webhook redirect-URI registration, and gate-serialized rotating refresh tokens.
/// </summary>
public sealed class AtlassianTokenService<TOptions>(
    IOptionsMonitor<TOptions> options,
    IOAuthTokenStore tokenStore,
    IOAuthRedirectUriStore redirectUriStore,
    IHttpClientFactory httpClientFactory,
    ILogger<AtlassianTokenService<TOptions>> logger)
    where TOptions : class, IAtlassianOAuthOptions
{
    private static readonly TimeSpan StateLifetime = TimeSpan.FromMinutes(15);

    private readonly SemaphoreSlim refreshGate = new(1, 1);
    private readonly ConcurrentDictionary<string, IssuedState> issuedStates = new(StringComparer.Ordinal);
    private int grantVersion;

    private TOptions Options => options.CurrentValue;

    public int GrantVersion => Volatile.Read(ref grantVersion);

    public async Task<string> BuildAuthorizationUrlAsync(CancellationToken cancellationToken)
    {
        RequireClient();
        var authorizeUri = HttpsUriValidator.RequireHttpsOrLoopback(Options.AuthorizeUrl, $"{Options.SectionPrefix}:AuthorizeUrl");

        var redirectUri = (await GetRedirectUriAsync(cancellationToken).ConfigureAwait(false)).RedirectUri
            ?? throw new InvalidOperationException(
                $"There is no redirect URL yet. Save the {Options.ProviderName} connection in INTERA so Core registers its callback address "
                + $"(or set {Options.SectionPrefix}:RedirectUri for a deployment with its own public host).");

        var now = DateTimeOffset.UtcNow;
        foreach (var (issued, entry) in issuedStates)
        {
            if (entry.ExpiresAt <= now)
            {
                issuedStates.TryRemove(issued, out _);
            }
        }

        var state = Base64Url(RandomNumberGenerator.GetBytes(32));
        issuedStates[state] = new IssuedState(now + StateLifetime, redirectUri);

        var query = string.Join(
            "&",
            "audience=api.atlassian.com",
            $"client_id={Uri.EscapeDataString(Options.ClientId)}",
            $"scope={Uri.EscapeDataString(NormalizeScopes(Options.Scopes))}",
            $"redirect_uri={Uri.EscapeDataString(redirectUri)}",
            $"state={Uri.EscapeDataString(state)}",
            "response_type=code",
            "prompt=consent");

        return $"{authorizeUri.AbsoluteUri.TrimEnd('?')}?{query}";
    }

    public async Task<OAuthRedirectUriState> GetRedirectUriAsync(CancellationToken cancellationToken)
    {
        if (!string.IsNullOrWhiteSpace(Options.RedirectUri))
        {
            return new OAuthRedirectUriState(Options.RedirectUri.Trim(), OAuthRedirectUriState.ConfigurationSource);
        }

        var registered = await redirectUriStore.GetAsync(cancellationToken).ConfigureAwait(false);
        return registered is null
            ? new OAuthRedirectUriState(null, null)
            : new OAuthRedirectUriState(registered, OAuthRedirectUriState.InteraSource);
    }

    public async Task<OAuthRedirectUriState> RegisterRedirectUriAsync(string? redirectUri, CancellationToken cancellationToken)
    {
        var validated = OAuthRedirectUriValidator.Validate(redirectUri);

        if (!string.IsNullOrWhiteSpace(Options.RedirectUri))
        {
            var configured = Options.RedirectUri.Trim();
            if (!string.Equals(configured, validated, StringComparison.Ordinal))
            {
                var envVar = $"{Options.SectionPrefix.ToUpperInvariant()}__REDIRECTURI";
                throw new OAuthRedirectUriConflictException(
                    $"This deployment configures its own redirect URL ({configured}), so INTERA's callback address ({validated}) is not used. "
                    + $"Clear {envVar} and redeploy to let INTERA relay the sign-in.");
            }

            return new OAuthRedirectUriState(configured, OAuthRedirectUriState.ConfigurationSource);
        }

        await redirectUriStore.SaveAsync(validated, cancellationToken).ConfigureAwait(false);
        logger.LogInformation("{Provider} redirect URL registered by INTERA: {RedirectUri}.", Options.ProviderName, validated);

        return new OAuthRedirectUriState(validated, OAuthRedirectUriState.InteraSource);
    }

    public async Task ExchangeAuthorizationCodeAsync(string code, string? state, CancellationToken cancellationToken)
    {
        if (string.IsNullOrWhiteSpace(code))
        {
            throw new AtlassianRequestException("The authorization code is missing.");
        }

        if (string.IsNullOrWhiteSpace(state)
            || !issuedStates.TryRemove(state, out var issued)
            || issued.ExpiresAt <= DateTimeOffset.UtcNow)
        {
            throw new AtlassianRequestException(
                $"The authorization state is unknown or expired. Test connection on the {Options.ProviderName} instance in INTERA (or call GET /oauth/authorize-url) — a link is valid once, for 15 minutes.");
        }

        RequireClient();

        var response = await RequestTokenAsync(
            new Dictionary<string, string>
            {
                ["grant_type"] = "authorization_code",
                ["client_id"] = Options.ClientId,
                ["client_secret"] = Options.ClientSecret,
                ["code"] = code,
                ["redirect_uri"] = issued.RedirectUri
            },
            cancellationToken).ConfigureAwait(false);

        await SaveAsync(response, previousRefreshToken: null, cancellationToken).ConfigureAwait(false);
        Interlocked.Increment(ref grantVersion);

        logger.LogInformation("Atlassian grant stored for {Provider} (scopes: {Scope}).", Options.ProviderName, response.Scope);
    }

    public async Task<string> GetAccessTokenAsync(CancellationToken cancellationToken)
    {
        var token = await tokenStore.GetAsync(Options.ProviderName, cancellationToken).ConfigureAwait(false)
            ?? throw NotAuthorised();

        if (!NeedsRefresh(token))
        {
            return token.AccessToken!;
        }

        token = await RefreshUnderGateAsync(token.AccessToken, force: false, cancellationToken).ConfigureAwait(false);
        return token.AccessToken!;
    }

    public async Task<string> RefreshAfterRejectionAsync(string rejectedAccessToken, CancellationToken cancellationToken)
    {
        var token = await RefreshUnderGateAsync(rejectedAccessToken, force: true, cancellationToken).ConfigureAwait(false);
        return token.AccessToken!;
    }

    public Task RefreshAsync(CancellationToken cancellationToken) =>
        RefreshUnderGateAsync(rejectedAccessToken: null, force: true, cancellationToken);

    public async Task<AtlassianOAuthStatus> GetStatusAsync(CancellationToken cancellationToken, string? authMode = null)
    {
        var token = await tokenStore.GetAsync(Options.ProviderName, cancellationToken).ConfigureAwait(false);
        var redirect = await GetRedirectUriAsync(cancellationToken).ConfigureAwait(false);

        return new AtlassianOAuthStatus(
            !string.IsNullOrWhiteSpace(Options.ClientId) && !string.IsNullOrWhiteSpace(Options.ClientSecret),
            !string.IsNullOrWhiteSpace(token?.AccessToken),
            !string.IsNullOrWhiteSpace(token?.RefreshToken),
            token?.AccessTokenExpiresAt,
            token?.UpdatedAt,
            token?.Scope,
            redirect.RedirectUri ?? string.Empty,
            redirect.Source,
            authMode);
    }

    public async Task<DateTimeOffset?> GetLastRefreshAsync(CancellationToken cancellationToken)
    {
        var token = await tokenStore.GetAsync(Options.ProviderName, cancellationToken).ConfigureAwait(false);
        return string.IsNullOrWhiteSpace(token?.RefreshToken) ? null : token.UpdatedAt;
    }

    private async Task<OAuthToken> RefreshUnderGateAsync(string? rejectedAccessToken, bool force, CancellationToken cancellationToken)
    {
        await refreshGate.WaitAsync(cancellationToken).ConfigureAwait(false);
        try
        {
            var token = await tokenStore.GetAsync(Options.ProviderName, cancellationToken).ConfigureAwait(false)
                ?? throw NotAuthorised();

            var alreadyReplaced = rejectedAccessToken is not null
                && !string.Equals(token.AccessToken, rejectedAccessToken, StringComparison.Ordinal);
            if (alreadyReplaced && !NeedsRefresh(token))
            {
                return token;
            }

            if (!force && !NeedsRefresh(token))
            {
                return token;
            }

            if (string.IsNullOrWhiteSpace(token.RefreshToken))
            {
                throw NotAuthorised();
            }

            RequireClient();

            var response = await RequestTokenAsync(
                new Dictionary<string, string>
                {
                    ["grant_type"] = "refresh_token",
                    ["client_id"] = Options.ClientId,
                    ["client_secret"] = Options.ClientSecret,
                    ["refresh_token"] = token.RefreshToken
                },
                cancellationToken).ConfigureAwait(false);

            return await SaveAsync(response, token.RefreshToken, cancellationToken).ConfigureAwait(false);
        }
        finally
        {
            refreshGate.Release();
        }
    }

    private async Task<AtlassianTokenResponse> RequestTokenAsync(Dictionary<string, string> body, CancellationToken cancellationToken)
    {
        var tokenUri = HttpsUriValidator.RequireHttpsOrLoopback(Options.TokenUrl, $"{Options.SectionPrefix}:TokenUrl");

        using var request = new HttpRequestMessage(HttpMethod.Post, tokenUri)
        {
            Content = JsonContent.Create(body)
        };
        request.Headers.Accept.Add(new MediaTypeWithQualityHeaderValue("application/json"));

        using var response = await httpClientFactory.CreateClient(Options.HttpClientName)
            .SendAsync(request, cancellationToken).ConfigureAwait(false);
        var text = await response.Content.ReadAsStringAsync(cancellationToken).ConfigureAwait(false);

        AtlassianTokenResponse? parsed = null;
        try
        {
            parsed = JsonSerializer.Deserialize<AtlassianTokenResponse>(text);
        }
        catch (JsonException)
        {
            // Reported below with HTTP status.
        }

        if (response.IsSuccessStatusCode && !string.IsNullOrWhiteSpace(parsed?.AccessToken))
        {
            return parsed;
        }

        var error = parsed?.Error;
        var detail = string.IsNullOrWhiteSpace(parsed?.ErrorDescription) ? error : $"{error}: {parsed.ErrorDescription}";

        throw error switch
        {
            "invalid_grant" or "access_denied" => new AtlassianAuthorizationException(
                $"Atlassian refused the stored grant ({detail}). Authorise this deployment again: GET /oauth/authorize-url."),
            "invalid_client" or "unauthorized_client" => new AtlassianAuthorizationException(
                $"Atlassian refused the client credentials ({detail}) — check {Options.SectionPrefix}:ClientId and {Options.SectionPrefix}:ClientSecret."),
            _ when response.StatusCode is HttpStatusCode.BadRequest or HttpStatusCode.Unauthorized or HttpStatusCode.Forbidden =>
                new AtlassianAuthorizationException($"Atlassian's token endpoint answered {(int)response.StatusCode}: {detail ?? Truncate(text)}"),
            _ => new AtlassianUpstreamException($"Atlassian's token endpoint answered {(int)response.StatusCode}: {detail ?? Truncate(text)}")
        };
    }

    private async Task<OAuthToken> SaveAsync(AtlassianTokenResponse response, string? previousRefreshToken, CancellationToken cancellationToken)
    {
        var token = new OAuthToken(
            Options.ProviderName,
            response.AccessToken,
            string.IsNullOrWhiteSpace(response.RefreshToken) ? previousRefreshToken : response.RefreshToken,
            response.TokenType,
            response.Scope,
            response.ExpiresIn is { } seconds ? DateTimeOffset.UtcNow.AddSeconds(seconds) : null,
            DateTimeOffset.UtcNow);

        await tokenStore.SaveAsync(token, cancellationToken).ConfigureAwait(false);
        return token;
    }

    private bool NeedsRefresh(OAuthToken token) =>
        string.IsNullOrWhiteSpace(token.AccessToken)
        || (token.AccessTokenExpiresAt is { } expiresAt
            && expiresAt <= DateTimeOffset.UtcNow.AddSeconds(Options.AccessTokenRefreshSkewSeconds));

    private void RequireClient()
    {
        if (string.IsNullOrWhiteSpace(Options.ClientId) || string.IsNullOrWhiteSpace(Options.ClientSecret))
        {
            throw new InvalidOperationException($"{Options.SectionPrefix}:ClientId and {Options.SectionPrefix}:ClientSecret are not configured.");
        }
    }

    private AtlassianAuthorizationException NotAuthorised() =>
        new($"This deployment is not connected to {Options.ProviderName} yet. Test connection in INTERA gives a sign-in link (so does GET /oauth/authorize-url); open it and sign in to Atlassian.");

    private static string NormalizeScopes(string scopes) =>
        string.Join(' ', scopes.Split([' ', ',', '\n', '\r', '\t'], StringSplitOptions.RemoveEmptyEntries));

    private static string Base64Url(byte[] bytes) =>
        Convert.ToBase64String(bytes).TrimEnd('=').Replace('+', '-').Replace('/', '_');

    private static string Truncate(string text) => text.Length <= 300 ? text : $"{text[..300]}…";

    private sealed record IssuedState(DateTimeOffset ExpiresAt, string RedirectUri);

    private sealed class AtlassianTokenResponse
    {
        [JsonPropertyName("access_token")]
        public string? AccessToken { get; init; }

        [JsonPropertyName("refresh_token")]
        public string? RefreshToken { get; init; }

        [JsonPropertyName("token_type")]
        public string? TokenType { get; init; }

        [JsonPropertyName("scope")]
        public string? Scope { get; init; }

        [JsonPropertyName("expires_in")]
        public int? ExpiresIn { get; init; }

        [JsonPropertyName("error")]
        public string? Error { get; init; }

        [JsonPropertyName("error_description")]
        public string? ErrorDescription { get; init; }
    }
}
