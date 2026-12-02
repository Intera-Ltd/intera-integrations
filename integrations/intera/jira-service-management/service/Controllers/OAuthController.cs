using Intera.Common.Authentication;
using Intera.Common.Controllers;
using Intera.Common.Infrastructure.Atlassian;
using Intera.Common.Infrastructure.OAuth;
using Intera.Common.Swagger;
using Intera.JiraServiceManagement.Api.Options;
using Microsoft.AspNetCore.Mvc;
using Microsoft.Extensions.Options;
using System.Net;
using System.Text.Json.Serialization;

namespace Intera.JiraServiceManagement.Api.Controllers;

[ApiController]
[Route("oauth")]
[RequireAccessToken]
[SwaggerManualToken]
public sealed class OAuthController(
    AtlassianTokenService<JsmOptions> tokens,
    IOptionsMonitor<JsmOptions> options) : ControllerBase
{
    [HttpGet("authorize-url")]
    public async Task<ActionResult<ApiResponse<object>>> GetAuthorizeUrlAsync(CancellationToken cancellationToken)
    {
        try
        {
            var url = await tokens.BuildAuthorizationUrlAsync(cancellationToken).ConfigureAwait(false);
            return Ok(ApiResponse<object>.Success(new { url }));
        }
        catch (Exception exception) when (JsmControllerBase.Map(this, exception) is { } result)
        {
            return result;
        }
    }

    [HttpPut("redirect-uri")]
    public async Task<ActionResult<ApiResponse<OAuthRedirectUriState>>> RegisterRedirectUriAsync(
        [FromBody] RedirectUriRegistration? registration,
        CancellationToken cancellationToken)
    {
        try
        {
            var state = await tokens.RegisterRedirectUriAsync(registration?.RedirectUri, cancellationToken).ConfigureAwait(false);
            return Ok(ApiResponse<OAuthRedirectUriState>.Success(state));
        }
        catch (Exception exception) when (JsmControllerBase.Map(this, exception) is { } result)
        {
            return result;
        }
    }

    [HttpGet("callback")]
    public async Task<IActionResult> CallbackAsync(
        [FromQuery] string? code,
        [FromQuery] string? state,
        [FromQuery] string? error,
        [FromQuery(Name = "error_description")] string? errorDescription,
        CancellationToken cancellationToken)
    {
        if (!string.IsNullOrWhiteSpace(error))
        {
            return Page(HttpStatusCode.BadRequest, "Jira Service Management did not connect", $"Atlassian answered: {error} {errorDescription}");
        }

        try
        {
            await tokens.ExchangeAuthorizationCodeAsync(code ?? string.Empty, state, cancellationToken).ConfigureAwait(false);
            return Page(HttpStatusCode.OK, "Jira Service Management connected", "The grant is stored and will be refreshed automatically. This window can be closed.");
        }
        catch (Exception exception) when (exception is AtlassianRequestException or AtlassianAuthorizationException or AtlassianUpstreamException or InvalidOperationException or HttpRequestException or TaskCanceledException { InnerException: TimeoutException })
        {
            return Page(HttpStatusCode.BadRequest, "Jira Service Management did not connect", exception.Message);
        }
    }

    [HttpPost("refresh")]
    public async Task<ActionResult<ApiResponse<object>>> RefreshAsync(CancellationToken cancellationToken)
    {
        if (options.CurrentValue.UseBasicAuth)
        {
            return Ok(ApiResponse<object>.Success(new { status = "basic_auth" }));
        }

        try
        {
            await tokens.RefreshAsync(cancellationToken).ConfigureAwait(false);
            return Ok(ApiResponse<object>.Success(new { status = "refreshed" }));
        }
        catch (Exception exception) when (JsmControllerBase.Map(this, exception) is { } result)
        {
            return result;
        }
    }

    [HttpGet("status")]
    public async Task<ActionResult<AtlassianOAuthStatus>> StatusAsync(CancellationToken cancellationToken)
    {
        var current = options.CurrentValue;
        if (current.UseBasicAuth)
        {
            var configured = current.HasBasicAuth;
            return Ok(new AtlassianOAuthStatus(
                Configured: configured,
                HasAccessToken: configured,
                HasRefreshToken: false,
                AccessTokenExpiresAt: null,
                UpdatedAt: null,
                Scope: "basic",
                RedirectUri: string.Empty,
                RedirectUriSource: "basic",
                AuthMode: "basic"));
        }

        return Ok(await tokens.GetStatusAsync(cancellationToken, current.HasOAuthClient ? "oauth" : "none").ConfigureAwait(false));
    }

    public sealed record RedirectUriRegistration([property: JsonPropertyName("redirect_uri")] string? RedirectUri);

    private ContentResult Page(HttpStatusCode status, string title, string message) => new()
    {
        StatusCode = (int)status,
        ContentType = "text/html; charset=utf-8",
        Content = $"<!doctype html><html><head><meta charset=\"utf-8\"><title>{WebUtility.HtmlEncode(title)}</title></head>"
            + $"<body style=\"font-family:sans-serif;margin:3em\"><h1>{WebUtility.HtmlEncode(title)}</h1><p>{WebUtility.HtmlEncode(message)}</p></body></html>"
    };
}
