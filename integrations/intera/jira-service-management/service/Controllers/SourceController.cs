using Intera.Common.Authentication;
using Intera.Common.Controllers;
using Intera.Common.Models.Query;
using Intera.Common.Swagger;
using Intera.JiraServiceManagement.Api.Models;
using Intera.JiraServiceManagement.Api.Services;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.Mvc.ModelBinding;

namespace Intera.JiraServiceManagement.Api.Controllers;

[RequireAccessToken]
[SwaggerManualToken]
public sealed class SourceController(IJsmDataService dataService) : JsmControllerBase
{
    [HttpPost("{source}/query")]
    public async Task<ActionResult<ApiResponse<IReadOnlyList<IReadOnlyDictionary<string, object?>>>>> QueryAsync(
        string source,
        [FromBody(EmptyBodyBehavior = EmptyBodyBehavior.Allow)] QueryRequest? query,
        CancellationToken cancellationToken)
    {
        if (!JsmSources.ById.TryGetValue(source, out var definition))
        {
            return NotFound(ApiResponse<object?>.Fail(
                $"Unknown data source '{source}'. Known: {string.Join(", ", JsmSources.All.Select(static item => item.Id))}."));
        }

        var site = RequestedSite;
        var serviceDesks = RequestedServiceDesks;
        var scope = RequestedJqlScope;

        return await QueryRowsAsync(
            ct => dataService.LoadAsync(definition, query, site, serviceDesks, scope, ct),
            query,
            definition.Allowlist,
            cancellationToken).ConfigureAwait(false);
    }
}
