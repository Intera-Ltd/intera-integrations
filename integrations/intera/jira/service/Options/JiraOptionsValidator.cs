using Intera.Common.Infrastructure.Atlassian;
using Intera.Common.Infrastructure.Http;
using Intera.Common.Infrastructure.OAuth;
using Microsoft.Extensions.Options;

namespace Intera.Jira.Api.Options;

public sealed class JiraOptionsValidator : IValidateOptions<JiraOptions>
{
    public ValidateOptionsResult Validate(string? name, JiraOptions options)
    {
        ArgumentNullException.ThrowIfNull(options);

        var failures = new List<string>();

        var mode = JiraOptions.NormalizeAuthType(options.AuthType);
        var hasClientId = !string.IsNullOrWhiteSpace(options.ClientId);
        var hasClientSecret = !string.IsNullOrWhiteSpace(options.ClientSecret);
        var hasEmail = !string.IsNullOrWhiteSpace(options.Email);
        var hasApiToken = !string.IsNullOrWhiteSpace(options.ApiToken);

        if (mode == JiraOptions.ApiTokenAuthType)
        {
            if (!hasEmail)
            {
                failures.Add("Jira:Email must be configured when Jira:AuthType is api_token.");
            }

            if (!hasApiToken)
            {
                failures.Add("Jira:ApiToken must be configured when Jira:AuthType is api_token.");
            }

            if (string.IsNullOrWhiteSpace(options.SiteUrl))
            {
                failures.Add("Jira:SiteUrl must be configured as an https:// Jira site URL when Jira:AuthType is api_token.");
            }
            else
            {
                ValidateHttpsUrl(options.SiteUrl.Trim(), "Jira:SiteUrl", failures);
            }
        }
        else if (mode == JiraOptions.OAuth2AuthType)
        {
            if (!hasClientId)
            {
                failures.Add("Jira:ClientId must be configured when Jira:AuthType is oauth2.");
            }

            if (!hasClientSecret)
            {
                failures.Add("Jira:ClientSecret must be configured when Jira:AuthType is oauth2.");
            }

            ValidateOptionalSiteUrl(options.SiteUrl, failures);
        }
        else if (mode is not null)
        {
            failures.Add($"Jira:AuthType must be '{JiraOptions.OAuth2AuthType}' or '{JiraOptions.ApiTokenAuthType}'.");
        }
        else
        {
            if (hasClientId != hasClientSecret)
            {
                failures.Add("Jira:ClientId and Jira:ClientSecret must both be configured together for OAuth 2.0.");
            }

            if (hasEmail != hasApiToken)
            {
                failures.Add("Jira:Email and Jira:ApiToken must both be configured together for Basic authentication.");
            }

            if (hasEmail || hasApiToken)
            {
                if (string.IsNullOrWhiteSpace(options.SiteUrl))
                {
                    failures.Add("Jira:SiteUrl must be configured as an https:// Jira site URL when using Basic authentication.");
                }
                else
                {
                    ValidateHttpsUrl(options.SiteUrl.Trim(), "Jira:SiteUrl", failures);
                }
            }
            else
            {
                ValidateOptionalSiteUrl(options.SiteUrl, failures);
            }

            if (!options.HasBasicAuth && !options.HasOAuthClient && failures.Count == 0)
            {
                failures.Add("Configure either Atlassian OAuth 2.0 (Jira:ClientId, Jira:ClientSecret) or API Token authentication (Jira:SiteUrl, Jira:Email, Jira:ApiToken).");
            }
        }

        ValidateHttpsUrl(options.AuthorizeUrl, "Jira:AuthorizeUrl", failures);
        ValidateHttpsUrl(options.TokenUrl, "Jira:TokenUrl", failures);
        ValidateHttpsUrl(options.ApiGatewayUrl, "Jira:ApiGatewayUrl", failures);
        ValidateHttpsUrl(options.AccessibleResourcesUrl, "Jira:AccessibleResourcesUrl", failures);

        ValidateDataFilePath(options.OAuthTokenFilePath, "Jira:OAuthTokenFilePath", failures);
        ValidateDataFilePath(options.RedirectUriFilePath, "Jira:RedirectUriFilePath", failures);

        if (!string.IsNullOrWhiteSpace(options.RedirectUri))
        {
            try
            {
                OAuthRedirectUriValidator.Validate(options.RedirectUri);
            }
            catch (ArgumentException exception)
            {
                failures.Add($"Jira:RedirectUri is invalid: {exception.Message}");
            }
        }

        if (!string.IsNullOrWhiteSpace(options.JqlScope))
        {
            try
            {
                AtlassianJql.ValidateScope(options.JqlScope, "Jira:JqlScope");
            }
            catch (AtlassianRequestException exception)
            {
                failures.Add(exception.Message);
            }
        }

        return failures.Count == 0
            ? ValidateOptionsResult.Success
            : ValidateOptionsResult.Fail(failures);
    }

    private static void ValidateOptionalSiteUrl(string? rawSiteUrl, List<string> failures)
    {
        if (string.IsNullOrWhiteSpace(rawSiteUrl))
        {
            return;
        }

        var site = rawSiteUrl.Trim();
        if (site.Contains("://", StringComparison.Ordinal)
            || site.StartsWith("http:", StringComparison.OrdinalIgnoreCase)
            || site.StartsWith("https:", StringComparison.OrdinalIgnoreCase))
        {
            ValidateHttpsUrl(site, "Jira:SiteUrl", failures);
        }
    }

    private static void ValidateHttpsUrl(string? url, string settingName, List<string> failures)
    {
        if (!HttpsUriValidator.TryValidateHttpsOrLoopback(url, out _, out var reason))
        {
            failures.Add($"{settingName} {reason}");
        }
    }

    private static void ValidateDataFilePath(string? path, string settingName, List<string> failures)
    {
        if (string.IsNullOrWhiteSpace(path))
        {
            failures.Add($"{settingName} must be configured.");
            return;
        }

        var segments = path.Trim().Split(['/', '\\'], StringSplitOptions.RemoveEmptyEntries);
        if (segments.Any(segment => string.Equals(segment, "..", StringComparison.Ordinal)))
        {
            failures.Add($"{settingName} must not contain '..' path traversal segments.");
        }
    }
}
