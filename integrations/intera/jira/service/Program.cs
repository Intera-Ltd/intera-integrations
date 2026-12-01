using Intera.Common.Infrastructure.Atlassian;
using Intera.Common.Infrastructure.Caching;
using Intera.Common.Infrastructure.Startup;
using Intera.Jira.Api.Clients;
using Intera.Jira.Api.Options;
using Intera.Jira.Api.Services;
using Microsoft.Extensions.Options;
using System.Net;

var builder = WebApplication.CreateBuilder(args);

builder.AddInteraApi("Intera.Jira.Api", requiresDataVolume: true);

builder.Services
    .AddOptions<JiraOptions>()
    .Bind(builder.Configuration.GetSection(JiraOptions.SectionName))
    .ValidateOnStart();
builder.Services.AddSingleton<IValidateOptions<JiraOptions>, JiraOptionsValidator>();

builder.Services.AddHttpClient(JiraOptions.ClientName, (serviceProvider, httpClient) =>
{
    var options = serviceProvider.GetRequiredService<IOptions<JiraOptions>>().Value;
    httpClient.Timeout = TimeSpan.FromSeconds(Math.Max(5, options.HttpTimeoutSeconds));
})
    .ConfigurePrimaryHttpMessageHandler(() => new HttpClientHandler
    {
        AutomaticDecompression = DecompressionMethods.GZip | DecompressionMethods.Deflate
    });

builder.Services.AddInteraFileOAuthStores(
    sp => sp.GetRequiredService<IOptionsMonitor<JiraOptions>>().CurrentValue.OAuthTokenFilePath,
    sp => sp.GetRequiredService<IOptionsMonitor<JiraOptions>>().CurrentValue.RedirectUriFilePath);

builder.Services.AddSingleton<AtlassianTokenService<JiraOptions>>();
builder.Services.AddSingleton<CoalescingResponseCache>();
builder.Services.AddSingleton<JiraClient>();
builder.Services.AddScoped<IJiraDataService, JiraDataService>();
builder.Services.AddHostedService<AtlassianTokenKeepAliveService<JiraOptions>>();

var app = builder.Build();

app.UseInteraApi(httpsRedirection: false);

app.Run();
