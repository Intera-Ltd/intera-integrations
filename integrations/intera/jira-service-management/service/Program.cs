using Intera.Common.Infrastructure.Atlassian;
using Intera.Common.Infrastructure.Caching;
using Intera.Common.Infrastructure.Startup;
using Intera.JiraServiceManagement.Api.Clients;
using Intera.JiraServiceManagement.Api.Options;
using Intera.JiraServiceManagement.Api.Services;
using Microsoft.Extensions.Options;
using System.Net;

var builder = WebApplication.CreateBuilder(args);

builder.AddInteraApi("Intera.JiraServiceManagement.Api", requiresDataVolume: true);

builder.Services
    .AddOptions<JsmOptions>()
    .Bind(builder.Configuration.GetSection(JsmOptions.SectionName))
    .ValidateOnStart();
builder.Services.AddSingleton<IValidateOptions<JsmOptions>, JsmOptionsValidator>();

builder.Services.AddHttpClient(JsmOptions.ClientName, (serviceProvider, httpClient) =>
{
    var options = serviceProvider.GetRequiredService<IOptions<JsmOptions>>().Value;
    httpClient.Timeout = TimeSpan.FromSeconds(Math.Max(5, options.HttpTimeoutSeconds));
})
    .ConfigurePrimaryHttpMessageHandler(() => new HttpClientHandler
    {
        AutomaticDecompression = DecompressionMethods.GZip | DecompressionMethods.Deflate
    });

builder.Services.AddInteraFileOAuthStores(
    sp => sp.GetRequiredService<IOptionsMonitor<JsmOptions>>().CurrentValue.OAuthTokenFilePath,
    sp => sp.GetRequiredService<IOptionsMonitor<JsmOptions>>().CurrentValue.RedirectUriFilePath);

builder.Services.AddSingleton<AtlassianTokenService<JsmOptions>>();
builder.Services.AddSingleton<CoalescingResponseCache>();
builder.Services.AddSingleton<JsmClient>();
builder.Services.AddScoped<IJsmDataService, JsmDataService>();
builder.Services.AddHostedService<AtlassianTokenKeepAliveService<JsmOptions>>();

var app = builder.Build();

app.UseInteraApi(httpsRedirection: false);

app.Run();
