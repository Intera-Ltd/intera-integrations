using Intera.Common.Authentication;
using Intera.Common.Controllers;
using Intera.Common.Swagger;
using Intera.JiraServiceManagement.Api.Clients;
using Intera.JiraServiceManagement.Api.Models;
using Intera.JiraServiceManagement.Api.Services;
using Microsoft.AspNetCore.Mvc;
using System.Text.Json;

namespace Intera.JiraServiceManagement.Api.Controllers;

[RequireAccessToken]
[SwaggerManualToken]
public sealed class SchemaController(JsmClient client, IJsmDataService dataService) : JsmControllerBase
{
    [HttpGet("sources")]
    public ActionResult<ApiResponse<IReadOnlyList<JsmSource>>> GetSources() => OkResponse(JsmSources.All);

    [HttpGet("sites")]
    public async Task<ActionResult<ApiResponse<IReadOnlyList<JsmSite>>>> GetSitesAsync(CancellationToken cancellationToken)
    {
        try
        {
            return OkResponse(await client.GetSitesAsync(cancellationToken).ConfigureAwait(false));
        }
        catch (Exception exception) when (MapFailure(exception) is { } result)
        {
            return result;
        }
    }

    [HttpGet("custom-fields")]
    public async Task<ActionResult<ApiResponse<IReadOnlyList<JsmCustomFieldDescriptor>>>> GetCustomFieldsAsync(CancellationToken cancellationToken)
    {
        try
        {
            return OkResponse(await dataService.GetTicketCustomFieldsAsync(RequestedSite, cancellationToken).ConfigureAwait(false));
        }
        catch (Exception exception) when (MapFailure(exception) is { } result)
        {
            return result;
        }
    }

    [HttpGet("raw/{**path}")]
    public async Task<ActionResult<ApiResponse<JsonElement>>> GetRawAsync(string path, CancellationToken cancellationToken)
    {
        try
        {
            if (string.IsNullOrWhiteSpace(path)
                || path.Contains("://", StringComparison.Ordinal)
                || path.Contains("..", StringComparison.Ordinal)
                || !path.StartsWith("rest/", StringComparison.OrdinalIgnoreCase))
            {
                return BadRequest(ApiResponse<object?>.Fail("Name a Jira / Service Desk REST path, e.g. raw/rest/servicedeskapi/servicedesk."));
            }

            var site = await client.ResolveSiteAsync(RequestedSite, cancellationToken).ConfigureAwait(false);
            var query = Request.Query
                .SelectMany(static pair => pair.Value.Select(value => new KeyValuePair<string, string>(pair.Key, value ?? string.Empty)))
                .ToList();
            var response = await client.GetRawAsync(site, path, query, cancellationToken).ConfigureAwait(false);

            return OkResponse(response.Root);
        }
        catch (Exception exception) when (MapFailure(exception) is { } result)
        {
            return result;
        }
    }
}
