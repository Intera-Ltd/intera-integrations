using Intera.Common.Controllers;
using Intera.Common.Infrastructure.Atlassian;
using Intera.Common.Infrastructure.OAuth;
using Intera.Common.Infrastructure.Query;
using Intera.Common.Models.Query;
using Microsoft.AspNetCore.Mvc;
using System.Globalization;

namespace Intera.JiraServiceManagement.Api.Controllers;

public abstract class JsmControllerBase : ApiControllerBase
{
    public const string SiteHeaderName = "X-Jsm-Site";
    public const string ServiceDesksHeaderName = "X-Jsm-Service-Desks";
    public const string JqlScopeHeaderName = "X-Jsm-Jql-Scope";

    protected string? RequestedSite => Header(SiteHeaderName);

    protected string? RequestedServiceDesks => Header(ServiceDesksHeaderName) is { } encoded ? Uri.UnescapeDataString(encoded) : null;

    protected string? RequestedJqlScope => Header(JqlScopeHeaderName) is { } encoded ? Uri.UnescapeDataString(encoded) : null;

    protected async Task<ActionResult<ApiResponse<IReadOnlyList<IReadOnlyDictionary<string, object?>>>>> QueryRowsAsync(
        Func<CancellationToken, Task<IReadOnlyList<IReadOnlyDictionary<string, object?>>>> load,
        QueryRequest? query,
        IReadOnlyDictionary<string, InMemoryQueryField> fields,
        CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(load);

        try
        {
            new InMemoryQueryEngine(fields).Execute([], query);

            var rows = await load(cancellationToken).ConfigureAwait(false);

            return QueryInMemoryResponse(rows, query, fields);
        }
        catch (Exception exception) when (MapFailure(exception) is { } result)
        {
            return result;
        }
    }

    protected ObjectResult? MapFailure(Exception exception) => Map(this, exception);

    internal static ObjectResult? Map(ControllerBase controller, Exception exception)
    {
        ArgumentNullException.ThrowIfNull(controller);

        switch (exception)
        {
            case AtlassianAuthorizationException:
                return controller.Unauthorized(ApiResponse<object?>.Fail(exception.Message));

            case AtlassianRequestException or ArgumentException:
                return controller.BadRequest(ApiResponse<object?>.Fail(exception.Message));

            case OAuthRedirectUriConflictException:
                return controller.Conflict(ApiResponse<object?>.Fail(exception.Message));

            case AtlassianRateLimitException rateLimit:
                if (rateLimit.RetryAfter is { } wait)
                {
                    controller.Response.Headers.RetryAfter = Math.Ceiling(wait.TotalSeconds).ToString(CultureInfo.InvariantCulture);
                }

                return controller.StatusCode(StatusCodes.Status429TooManyRequests, ApiResponse<object?>.Fail(exception.Message));

            case AtlassianUpstreamException:
                return controller.StatusCode(StatusCodes.Status502BadGateway, ApiResponse<object?>.Fail(exception.Message));

            case HttpRequestException or TaskCanceledException { InnerException: TimeoutException }:
                controller.HttpContext.RequestServices.GetRequiredService<ILogger<JsmControllerBase>>()
                    .LogWarning(exception, "Jira Service Management could not be reached for {Path}.", controller.Request.Path);
                return controller.StatusCode(
                    StatusCodes.Status502BadGateway,
                    ApiResponse<object?>.Fail($"Jira Service Management could not be reached: {exception.Message}"));

            case InvalidOperationException:
                return controller.StatusCode(StatusCodes.Status500InternalServerError, ApiResponse<object?>.Fail(exception.Message));

            default:
                return null;
        }
    }

    private string? Header(string name) =>
        Request.Headers.TryGetValue(name, out var value) && !string.IsNullOrWhiteSpace(value) ? value.ToString().Trim() : null;
}
