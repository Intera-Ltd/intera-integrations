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

        var hasClientId = !string.IsNullOrWhiteSpace(options.ClientId);
        var hasClientSecret = !string.IsNullOrWhiteSpace(options.ClientSecret);
        if (hasClientId != hasClientSecret)
        {
            failures.Add("Jsm:ClientId and Jsm:ClientSecret must both be configured together for OAuth 2.0.");
        }

        var hasEmail = !string.IsNullOrWhiteSpace(options.Email);
        var hasApiToken = !string.IsNullOrWhiteSpace(options.ApiToken);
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
        else if (!string.IsNullOrWhiteSpace(options.SiteUrl))
        {
            var site = options.SiteUrl.Trim();
            if (site.Contains("://", StringComparison.Ordinal)
                || site.StartsWith("http:", StringComparison.OrdinalIgnoreCase)
                || site.StartsWith("https:", StringComparison.OrdinalIgnoreCase))
            {
                ValidateHttpsUrl(site, "Jsm:SiteUrl", failures);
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
