using Intera.Common.Infrastructure.Atlassian;
using Intera.Common.Infrastructure.Http;
using Intera.Common.Infrastructure.OAuth;
using Microsoft.Extensions.Options;

namespace Intera.JiraServiceManagement.Api.Options;

public sealed class JsmOptionsValidator : IValidateOptions<JsmOptions>
{
    public ValidateOptionsResult Validate(string? name, JsmOptions options)
    {
        ArgumentNullException.ThrowIfNull(options);

        var failures = new List<string>();

        var mode = JsmOptions.NormalizeAuthType(options.AuthType);
        var hasClientId = !string.IsNullOrWhiteSpace(options.ClientId);
        var hasClientSecret = !string.IsNullOrWhiteSpace(options.ClientSecret);
        var hasEmail = !string.IsNullOrWhiteSpace(options.Email);
        var hasApiToken = !string.IsNullOrWhiteSpace(options.ApiToken);

        if (mode == JsmOptions.ApiTokenAuthType)
        {
            if (!hasEmail)
            {
                failures.Add("Jsm:Email must be configured when Jsm:AuthType is api_token.");
            }

            if (!hasApiToken)
            {
                failures.Add("Jsm:ApiToken must be configured when Jsm:AuthType is api_token.");
            }

            if (string.IsNullOrWhiteSpace(options.SiteUrl))
            {
                failures.Add("Jsm:SiteUrl must be configured as an https:// Jira site URL when Jsm:AuthType is api_token.");
            }
            else
            {
                ValidateHttpsUrl(options.SiteUrl.Trim(), "Jsm:SiteUrl", failures);
            }
        }
        else if (mode == JsmOptions.OAuth2AuthType)
        {
            if (!hasClientId)
            {
                failures.Add("Jsm:ClientId must be configured when Jsm:AuthType is oauth2.");
            }

            if (!hasClientSecret)
            {
                failures.Add("Jsm:ClientSecret must be configured when Jsm:AuthType is oauth2.");
            }

            ValidateOptionalSiteUrl(options.SiteUrl, failures);
        }
        else if (mode is not null)
        {
            failures.Add($"Jsm:AuthType must be '{JsmOptions.ApiTokenAuthType}' or '{JsmOptions.OAuth2AuthType}'.");
        }
        else
        {
            if (hasClientId != hasClientSecret)
            {
                failures.Add("Jsm:ClientId and Jsm:ClientSecret must both be configured together for OAuth 2.0.");
            }

            if (hasEmail != hasApiToken)
            {
                failures.Add("Jsm:Email and Jsm:ApiToken must both be configured together for Basic authentication.");
            }

            if (hasEmail || hasApiToken)
            {
                if (string.IsNullOrWhiteSpace(options.SiteUrl))
                {
                    failures.Add("Jsm:SiteUrl must be configured as an https:// Jira site URL when using Basic authentication.");
                }
                else
                {
                    ValidateHttpsUrl(options.SiteUrl.Trim(), "Jsm:SiteUrl", failures);
                }
            }
            else
            {
                ValidateOptionalSiteUrl(options.SiteUrl, failures);
            }

            if (!options.HasBasicAuth && !options.HasOAuthClient && failures.Count == 0)
            {
                failures.Add("Configure either API Token authentication (Jsm:SiteUrl, Jsm:Email, Jsm:ApiToken) or Atlassian OAuth 2.0 (Jsm:ClientId, Jsm:ClientSecret).");
            }
        }

        ValidateHttpsUrl(options.AuthorizeUrl, "Jsm:AuthorizeUrl", failures);
        ValidateHttpsUrl(options.TokenUrl, "Jsm:TokenUrl", failures);
        ValidateHttpsUrl(options.ApiGatewayUrl, "Jsm:ApiGatewayUrl", failures);
        ValidateHttpsUrl(options.AccessibleResourcesUrl, "Jsm:AccessibleResourcesUrl", failures);

        ValidateDataFilePath(options.OAuthTokenFilePath, "Jsm:OAuthTokenFilePath", failures);
        ValidateDataFilePath(options.RedirectUriFilePath, "Jsm:RedirectUriFilePath", failures);

        if (!string.IsNullOrWhiteSpace(options.RedirectUri))
        {
            try
            {
                OAuthRedirectUriValidator.Validate(options.RedirectUri);
            }
            catch (ArgumentException exception)
            {
                failures.Add($"Jsm:RedirectUri is invalid: {exception.Message}");
            }
        }

        if (!string.IsNullOrWhiteSpace(options.JqlScope))
        {
            try
            {
                AtlassianJql.ValidateScope(options.JqlScope, "Jsm:JqlScope");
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
            ValidateHttpsUrl(site, "Jsm:SiteUrl", failures);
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
