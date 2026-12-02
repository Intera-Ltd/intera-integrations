using Intera.Common.Infrastructure.Atlassian;

namespace Intera.JiraServiceManagement.Api.Options;

public sealed class JsmOptions : IAtlassianOAuthOptions
{
    public const string SectionName = "Jsm";
    public const string ClientName = "jsm";
    public const string ApiTokenAuthType = "api_token";
    public const string OAuth2AuthType = "oauth2";

    public string SectionPrefix => SectionName;

    public string HttpClientName => ClientName;

    /// <summary>Explicit authentication mode (<c>api_token</c> or <c>oauth2</c>).</summary>
    public string AuthType { get; set; } = string.Empty;

    public string ApiGatewayUrl { get; set; } = "https://api.atlassian.com";

    public string AccessibleResourcesUrl { get; set; } = "https://api.atlassian.com/oauth/token/accessible-resources";

    public string AuthorizeUrl { get; set; } = "https://auth.atlassian.com/authorize";

    public string TokenUrl { get; set; } = "https://auth.atlassian.com/oauth/token";

    /// <summary>Atlassian OAuth 2.0 (3LO) Client ID (optional when Basic authentication is used).</summary>
    public string ClientId { get; set; } = string.Empty;

    /// <summary>Atlassian OAuth 2.0 (3LO) Client Secret (optional when Basic authentication is used).</summary>
    public string ClientSecret { get; set; } = string.Empty;

    public string RedirectUri { get; set; } = string.Empty;

    public string RedirectUriFilePath { get; set; } = "App_Data/jsm-redirect-uri.json";

    public string OAuthTokenFilePath { get; set; } = "App_Data/jsm-oauth-token.json";

    public string ProviderName { get; set; } = "Jira Service Management";

    public string Scopes { get; set; } =
        "offline_access read:servicedesk-request manage:servicedesk-customer " +
        "read:jira-work read:jira-user read:group:jira read:field:jira";

    /// <summary>
    /// Jira Cloud site URL (<c>https://acme.atlassian.net</c>) — required for Basic authentication, optional default
    /// site URL or Cloud ID when using OAuth 2.0 (3LO).
    /// </summary>
    public string SiteUrl { get; set; } = string.Empty;

    /// <summary>Atlassian account email for Basic authentication (paired with <see cref="ApiToken"/>).</summary>
    public string Email { get; set; } = string.Empty;

    /// <summary>Atlassian API token for Basic authentication (paired with <see cref="Email"/> and <see cref="SiteUrl"/>).</summary>
    public string ApiToken { get; set; } = string.Empty;

    /// <summary>Optional comma-separated Service Desk IDs or project keys restricting all reads of this deployment.</summary>
    public string ServiceDeskIds { get; set; } = string.Empty;

    /// <summary>Optional JQL restriction ANDed onto every ticket read.</summary>
    public string JqlScope { get; set; } = string.Empty;

    /// <summary>Optional Jira custom field ID or name holding the responsible support group (<c>tickets.group_id</c>).</summary>
    public string GroupField { get; set; } = string.Empty;

    /// <summary>Optional Jira custom field ID or name mapped to <c>tickets.external_reference</c>.</summary>
    public string ExternalReferenceField { get; set; } = string.Empty;

    /// <summary>Optional organization detail field name mapped to <c>organizations.external_reference</c>.</summary>
    public string CustomerExternalReferenceField { get; set; } = string.Empty;

    /// <summary>Comma-separated custom field IDs or names (or <c>*</c>) exposed on <c>jsm_tickets</c>.</summary>
    public string TicketCustomFields { get; set; } = string.Empty;

    /// <summary>Comma-separated Jira status names normalized to <c>closed</c> in <c>css_status</c>.</summary>
    public string ClosedStatuses { get; set; } = "Closed, Canceled, Cancelled, Declined";

    public int MaxTicketsPerRead { get; set; } = 20_000;

    public int MaxRecordsPerList { get; set; } = 200_000;

    public int SearchPageSize { get; set; } = 100;

    public int PageSize { get; set; } = 100;

    public int ServiceDeskPageSize { get; set; } = 50;

    public int MaxFanoutTickets { get; set; } = 500;

    public int AccessTokenRefreshSkewSeconds { get; set; } = 120;

    public int RefreshTokenKeepAliveDays { get; set; } = 7;

    public int MaxParallelRequests { get; set; } = 4;

    public int MaxRetryAfterSeconds { get; set; } = 60;

    public int HttpTimeoutSeconds { get; set; } = 100;

    public int CacheSeconds { get; set; } = 120;

    public int ReferenceCacheSeconds { get; set; } = 900;

    public bool HasBasicAuth =>
        !string.IsNullOrWhiteSpace(Email) && !string.IsNullOrWhiteSpace(ApiToken) && !string.IsNullOrWhiteSpace(SiteUrl);

    public bool HasOAuthClient =>
        !string.IsNullOrWhiteSpace(ClientId) && !string.IsNullOrWhiteSpace(ClientSecret);

    public bool UseBasicAuth =>
        NormalizeAuthType(AuthType) switch
        {
            ApiTokenAuthType => true,
            OAuth2AuthType => false,
            _ => HasBasicAuth
        };

    public bool IsConfigured => UseBasicAuth ? HasBasicAuth : HasOAuthClient;

    public static string? NormalizeAuthType(string? raw) =>
        raw?.Trim().ToLowerInvariant() switch
        {
            null or "" => null,
            "api_token" or "basic" => ApiTokenAuthType,
            "oauth2" or "oauth" => OAuth2AuthType,
            var other => other
        };
}
