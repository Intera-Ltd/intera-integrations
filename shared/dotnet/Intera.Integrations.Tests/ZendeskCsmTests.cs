using Intera.Common.Authentication;
using Intera.Common.Infrastructure.OAuth;
using Intera.Common.Infrastructure.Startup;
using Intera.Zendesk.Api.Clients;
using Intera.Zendesk.Api.Controllers;
using Intera.Zendesk.Api.Infrastructure;
using Intera.Zendesk.Api.Models;
using Intera.Zendesk.Api.Options;
using Intera.Zendesk.Api.Services;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.TestHost;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Options;
using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Security.Cryptography;
using System.Text.Json;
using Xunit;

namespace Intera.Integrations.Tests;

public sealed class ZendeskCsmTests
{
    private const string InboundToken = "zd-service-token";

    private static string RandomDataKeyBase64() =>
        Convert.ToBase64String(RandomNumberGenerator.GetBytes(ServiceSecretsOptions.ExpectedDataKeyBytes));

    [Fact]
    public async Task Tickets_SideloadsMetricSetsOnlyWhenNeeded_AndNormalizesStatusChannelAndTimestamps()
    {
        var ct = TestContext.Current.CancellationToken;
        var tempDir = Path.Combine(Path.GetTempPath(), $"intera-zd-csm-{Guid.NewGuid():N}");

        try
        {
            var upstream = new StubHttpMessageHandler((request, _) =>
            {
                var url = request.RequestUri!.AbsoluteUri;
                if (url.Contains("/api/v2/tickets?", StringComparison.Ordinal))
                {
                    var withMetrics = url.Contains("include=metric_sets", StringComparison.Ordinal);
                    var json = withMetrics
                        ? """
                          {
                            "tickets": [
                              {
                                "id": 4202,
                                "subject": "Billing hold",
                                "status": "hold",
                                "priority": "high",
                                "via": { "channel": "web" },
                                "created_at": "2026-11-20T10:00:00Z",
                                "updated_at": "2026-11-20T12:00:00Z"
                              },
                              {
                                "id": 4204,
                                "subject": "Closed issue",
                                "status": "closed",
                                "priority": "normal",
                                "via": { "channel": "voice" },
                                "created_at": "2026-11-18T08:00:00Z",
                                "updated_at": "2026-11-19T14:00:00Z"
                              }
                            ],
                            "metric_sets": [
                              {
                                "ticket_id": 4202,
                                "reply_time_in_minutes": { "calendar": 30, "business": 15 },
                                "solved_at": null,
                                "status_updated_at": "2026-11-20T11:00:00Z"
                              },
                              {
                                "ticket_id": 4204,
                                "reply_time_in_minutes": { "calendar": 12, "business": 12 },
                                "solved_at": "2026-11-18T09:00:00Z",
                                "status_updated_at": "2026-11-19T13:30:00Z"
                              }
                            ],
                            "meta": { "has_more": false }
                          }
                          """
                        : """
                          {
                            "tickets": [
                              {
                                "id": 4202,
                                "subject": "Billing hold",
                                "status": "hold",
                                "created_at": "2026-11-20T10:00:00Z",
                                "updated_at": "2026-11-20T12:00:00Z"
                              }
                            ],
                            "meta": { "has_more": false }
                          }
                          """;
                    return Task.FromResult(StubHttpMessageHandler.Json(HttpStatusCode.OK, json));
                }

                throw new InvalidOperationException($"Unexpected upstream URL: {url}");
            });

            await using var app = await StartTestServerAsync(tempDir, upstream, ct);
            using var client = app.GetTestClient();

            // 1. Aggregate query that does not touch first_response_at / solved_at / closed_at avoids include=metric_sets.
            var countDoc = await PostQueryAsync(client, "tickets", new
            {
                result = new
                {
                    expressions = new[]
                    {
                        new { alias = "cnt", expression = new { type = "aggregate", action = "count" } }
                    }
                }
            }, ct);
            Assert.DoesNotContain(upstream.RequestedUris, u => u!.Query.Contains("include=metric_sets", StringComparison.Ordinal));
            Assert.Equal(1, countDoc.RootElement.GetProperty("data")[0].GetProperty("cnt").GetInt32());

            // 2. Passthrough query sideloads metric_sets in one call and populates CSM fields.
            var rowsDoc = await PostQueryAsync(client, "tickets", new { top = 10 }, ct);
            Assert.Contains(upstream.RequestedUris, u => u!.Query.Contains("include=metric_sets", StringComparison.Ordinal));

            var rows = rowsDoc.RootElement.GetProperty("data");
            Assert.Equal(2, rows.GetArrayLength());

            var first = rows[0];
            Assert.Equal("4202", first.GetProperty("ticket_id").GetString());
            Assert.Equal("4202", first.GetProperty("ticket_number").GetString());
            Assert.Equal("hold", first.GetProperty("status").GetString());
            Assert.Equal("on_hold", first.GetProperty("csm_status").GetString());
            Assert.Equal("portal", first.GetProperty("csm_channel").GetString());
            Assert.Equal("2026-11-20T10:30:00Z", first.GetProperty("first_response_at").GetDateTimeOffset().ToUniversalTime().ToString("yyyy-MM-ddTHH:mm:ssZ"));
            Assert.Equal(JsonValueKind.Null, first.GetProperty("solved_at").ValueKind);
            Assert.Equal(JsonValueKind.Null, first.GetProperty("closed_at").ValueKind);

            var second = rows[1];
            Assert.Equal("closed", second.GetProperty("csm_status").GetString());
            Assert.Equal("phone", second.GetProperty("csm_channel").GetString());
            Assert.Equal("2026-11-18T08:12:00Z", second.GetProperty("first_response_at").GetDateTimeOffset().ToUniversalTime().ToString("yyyy-MM-ddTHH:mm:ssZ"));
            Assert.Equal("2026-11-18T09:00:00Z", second.GetProperty("solved_at").GetDateTimeOffset().ToUniversalTime().ToString("yyyy-MM-ddTHH:mm:ssZ"));
            Assert.Equal("2026-11-19T13:30:00Z", second.GetProperty("closed_at").GetDateTimeOffset().ToUniversalTime().ToString("yyyy-MM-ddTHH:mm:ssZ"));
        }
        finally
        {
            if (Directory.Exists(tempDir))
            {
                Directory.Delete(tempDir, recursive: true);
            }
        }
    }

    [Fact]
    public async Task TicketSla_Audits_Attachments_AndReferenceNormalizers_ProduceExpectedCsmRows()
    {
        var ct = TestContext.Current.CancellationToken;
        var tempDir = Path.Combine(Path.GetTempPath(), $"intera-zd-sources-{Guid.NewGuid():N}");

        try
        {
            var upstream = new StubHttpMessageHandler((request, _) =>
            {
                var url = request.RequestUri!.AbsoluteUri;
                if (url.Contains("/api/v2/incremental/ticket_metric_events", StringComparison.Ordinal))
                {
                    return Task.FromResult(StubHttpMessageHandler.Json(HttpStatusCode.OK, """
                        {
                          "ticket_metric_events": [
                            { "id": 1, "ticket_id": 500, "metric": "reply_time", "instance_id": 1, "type": "activate", "time": "2026-11-24T10:00:00Z" },
                            { "id": 2, "ticket_id": 500, "metric": "reply_time", "instance_id": 1, "type": "apply_sla", "time": "2026-11-24T10:00:00Z", "sla": { "target": 60, "business_hours": true, "policy": { "id": 10, "title": "VIP SLA" } } },
                            { "id": 3, "ticket_id": 500, "metric": "reply_time", "instance_id": 1, "type": "breach", "time": "2026-11-24T11:00:00Z", "deleted": true },
                            { "id": 4, "ticket_id": 500, "metric": "reply_time", "instance_id": 1, "type": "fulfill", "time": "2026-11-24T10:40:00Z", "status": { "calendar": 40, "business": 40 } },
                            { "id": 5, "ticket_id": 502, "metric": "agent_work_time", "instance_id": 0, "type": "activate", "time": "2026-11-24T10:00:00Z" }
                          ],
                          "end_of_stream": true
                        }
                        """));
                }

                if (url.Contains("/api/v2/tickets/500/audits", StringComparison.Ordinal))
                {
                    return Task.FromResult(StubHttpMessageHandler.Json(HttpStatusCode.OK, """
                        {
                          "audits": [
                            {
                              "id": 900,
                              "ticket_id": 500,
                              "author_id": 70,
                              "created_at": "2026-11-24T10:05:00Z",
                              "via": { "channel": "email" },
                              "events": [
                                { "id": 901, "type": "Change", "field_name": "status", "previous_value": "new", "value": "open" },
                                { "id": 902, "type": "Change", "field_name": "tags", "previous_value": [], "value": ["vip", "urgent"] }
                              ]
                            }
                          ],
                          "meta": { "has_more": false }
                        }
                        """));
                }

                if (url.Contains("/api/v2/tickets/500/comments", StringComparison.Ordinal))
                {
                    return Task.FromResult(StubHttpMessageHandler.Json(HttpStatusCode.OK, """
                        {
                          "comments": [
                            {
                              "id": 800,
                              "author_id": 70,
                              "public": true,
                              "body": "<p>Attached log</p>",
                              "plain_body": "Attached log",
                              "created_at": "2026-11-24T10:06:00Z",
                              "via": { "channel": "web" },
                              "attachments": [
                                {
                                  "id": 700,
                                  "file_name": "trace.log",
                                  "content_type": "text/plain",
                                  "size": 2048,
                                  "content_url": "https://acme.zendesk.com/attachments/token/abc/?name=trace.log",
                                  "inline": false
                                }
                              ]
                            }
                          ],
                          "meta": { "has_more": false }
                        }
                        """));
                }

                if (url.Contains("/api/v2/users?", StringComparison.Ordinal))
                {
                    return Task.FromResult(StubHttpMessageHandler.Json(HttpStatusCode.OK, """
                        {
                          "users": [
                            { "id": 70, "name": "Alice Customer", "role": "end-user", "active": true, "suspended": false },
                            { "id": 72, "name": "Suspended User", "role": "end-user", "active": true, "suspended": true }
                          ],
                          "meta": { "has_more": false }
                        }
                        """));
                }

                if (url.Contains("/api/v2/groups?", StringComparison.Ordinal))
                {
                    return Task.FromResult(StubHttpMessageHandler.Json(HttpStatusCode.OK, """
                        {
                          "groups": [
                            { "id": 10, "name": "Tier 1", "deleted": false },
                            { "id": 12, "name": "Retired Queue", "deleted": true }
                          ],
                          "meta": { "has_more": false }
                        }
                        """));
                }

                if (url.Contains("/api/v2/satisfaction_ratings?", StringComparison.Ordinal))
                {
                    return Task.FromResult(StubHttpMessageHandler.Json(HttpStatusCode.OK, """
                        {
                          "satisfaction_ratings": [
                            { "id": 300, "ticket_id": 500, "score": "good", "comment": "Fast help" },
                            { "id": 302, "ticket_id": 502, "score": "bad", "comment": "Slow" },
                            { "id": 304, "ticket_id": 504, "score": "offered", "comment": null }
                          ],
                          "meta": { "has_more": false }
                        }
                        """));
                }

                throw new InvalidOperationException($"Unexpected upstream URL: {url}");
            });

            await using var app = await StartTestServerAsync(tempDir, upstream, ct);
            using var client = app.GetTestClient();

            // Schema reports all 15 sources.
            using var schemaReq = new HttpRequestMessage(HttpMethod.Get, "/api/Schema/sources");
            schemaReq.Headers.Authorization = new AuthenticationHeaderValue("Bearer", InboundToken);
            var schemaRes = await client.SendAsync(schemaReq, ct);
            Assert.Equal(HttpStatusCode.OK, schemaRes.StatusCode);
            using var schemaDoc = JsonDocument.Parse(await schemaRes.Content.ReadAsStringAsync(ct));
            Assert.Equal(15, schemaDoc.RootElement.GetProperty("data").GetArrayLength());

            // 1. ticket_sla folds cycle 500:reply_time:1, ignores deleted breach and non-SLA event 502.
            var slaDoc = await PostQueryAsync(client, "ticket_sla", new { top = 10 }, ct);
            var slaRows = slaDoc.RootElement.GetProperty("data");
            Assert.Equal(1, slaRows.GetArrayLength());
            Assert.Equal("500:reply_time:1", slaRows[0].GetProperty("sla_id").GetString());
            Assert.Equal(60m, slaRows[0].GetProperty("target_minutes").GetDecimal());
            Assert.Equal(40m, slaRows[0].GetProperty("elapsed_minutes").GetDecimal());
            Assert.Equal(20m, slaRows[0].GetProperty("remaining_minutes").GetDecimal());
            Assert.False(slaRows[0].GetProperty("is_breached").GetBoolean());

            // 2. ticket_audits flattens events and formats array values.
            var ticketFilter = new
            {
                filter = new { type = "condition", field = "ticket_id", @operator = "=", value = "500" }
            };
            var auditsDoc = await PostQueryAsync(client, "ticket_audits", ticketFilter, ct);
            var auditRows = auditsDoc.RootElement.GetProperty("data");
            Assert.Equal(2, auditRows.GetArrayLength());
            Assert.Equal("900:901", auditRows[0].GetProperty("event_id").GetString());
            Assert.Equal("new", auditRows[0].GetProperty("old_value").GetString());
            Assert.Equal("open", auditRows[0].GetProperty("new_value").GetString());
            Assert.Equal("vip, urgent", auditRows[1].GetProperty("new_value").GetString());

            // 3. ticket_attachments extracts attachment metadata and comment timestamp.
            var attDoc = await PostQueryAsync(client, "ticket_attachments", ticketFilter, ct);
            var attRows = attDoc.RootElement.GetProperty("data");
            Assert.Equal(1, attRows.GetArrayLength());
            Assert.Equal("700", attRows[0].GetProperty("attachment_id").GetString());
            Assert.Equal("800", attRows[0].GetProperty("comment_id").GetString());
            Assert.Equal("trace.log", attRows[0].GetProperty("file_name").GetString());
            Assert.Equal(2048m, attRows[0].GetProperty("size_bytes").GetDecimal());

            // 4. users pushes down csm_role = 'customer' -> role[]=end-user and computes is_active.
            var usersDoc = await PostQueryAsync(client, "users", new
            {
                filter = new { type = "condition", field = "csm_role", @operator = "=", value = "customer" }
            }, ct);
            Assert.Contains(upstream.RequestedUris, u => u!.Query.Contains("role%5B%5D=end-user", StringComparison.OrdinalIgnoreCase));
            var userRows = usersDoc.RootElement.GetProperty("data");
            Assert.Equal(2, userRows.GetArrayLength());
            Assert.Equal("customer", userRows[0].GetProperty("csm_role").GetString());
            Assert.True(userRows[0].GetProperty("is_active").GetBoolean());
            Assert.False(userRows[1].GetProperty("is_active").GetBoolean());

            // 5. groups.is_active negates deleted.
            var groupsDoc = await PostQueryAsync(client, "groups", new { top = 10 }, ct);
            var groupRows = groupsDoc.RootElement.GetProperty("data");
            Assert.True(groupRows[0].GetProperty("is_active").GetBoolean());
            Assert.False(groupRows[1].GetProperty("is_active").GetBoolean());

            // 6. satisfaction_ratings maps good->100, bad->0, offered->null.
            var csatDoc = await PostQueryAsync(client, "satisfaction_ratings", new { top = 10 }, ct);
            var csatRows = csatDoc.RootElement.GetProperty("data");
            Assert.Equal(100m, csatRows[0].GetProperty("score_percent").GetDecimal());
            Assert.Equal(0m, csatRows[1].GetProperty("score_percent").GetDecimal());
            Assert.Equal(JsonValueKind.Null, csatRows[2].GetProperty("score_percent").ValueKind);
        }
        finally
        {
            if (Directory.Exists(tempDir))
            {
                Directory.Delete(tempDir, recursive: true);
            }
        }
    }

    private static async Task<WebApplication> StartTestServerAsync(
        string tempDir,
        StubHttpMessageHandler upstream,
        CancellationToken ct)
    {
        Directory.CreateDirectory(tempDir);
        var tokenPath = Path.Combine(tempDir, "zendesk-oauth.json");
        var dataKeyBytes = RandomNumberGenerator.GetBytes(ServiceSecretsOptions.ExpectedDataKeyBytes);
        var preseededStore = new FileOAuthTokenStore(() => tokenPath, new ServiceDataKey(dataKeyBytes));
        await preseededStore.SaveAsync(
            new OAuthToken("Zendesk", "zd-access-token", "zd-refresh-token", "Bearer", "read", DateTimeOffset.UtcNow.AddHours(2), DateTimeOffset.UtcNow),
            ct);

        var builder = WebApplication.CreateBuilder();
        builder.WebHost.UseTestServer();
        builder.Configuration.AddInMemoryCollection(new Dictionary<string, string?>
        {
            [ServiceSecretsOptions.ServiceTokenEnvironmentVariable] = InboundToken,
            [ServiceSecretsOptions.DataKeyEnvironmentVariable] = Convert.ToBase64String(dataKeyBytes)
        });
        builder.AddInteraApi("Intera.Zendesk.Api.Test", requiresDataVolume: true);

        var mvc = builder.Services.AddControllers();
        mvc.PartManager.ApplicationParts.Clear();
        mvc.AddApplicationPart(typeof(SourceController).Assembly);

        builder.Services
            .AddOptions<ZendeskOptions>()
            .Configure(o =>
            {
                o.Subdomain = "acme";
                o.ClientId = "zd-client";
                o.ClientSecret = "zd-secret";
                o.OAuthTokenFilePath = tokenPath;
                o.RedirectUriFilePath = Path.Combine(tempDir, "zendesk-redirect.json");
            })
            .ValidateOnStart();
        builder.Services.AddSingleton<IValidateOptions<ZendeskOptions>, ZendeskOptionsValidator>();
        builder.Services.AddHttpClient(ZendeskClient.HttpClientName)
            .ConfigurePrimaryHttpMessageHandler(() => upstream);
        builder.Services.AddInteraFileOAuthStores(
            sp => sp.GetRequiredService<IOptionsMonitor<ZendeskOptions>>().CurrentValue.OAuthTokenFilePath,
            sp => sp.GetRequiredService<IOptionsMonitor<ZendeskOptions>>().CurrentValue.RedirectUriFilePath);
        builder.Services.AddSingleton<ZendeskTokenService>();
        builder.Services.AddSingleton<ZendeskResponseCache>();
        builder.Services.AddSingleton<ZendeskClient>();
        builder.Services.AddScoped<IZendeskDataService, ZendeskDataService>();

        var app = builder.Build();
        app.UseInteraApi(httpsRedirection: false);
        await app.StartAsync(ct);
        return app;
    }

    private static async Task<JsonDocument> PostQueryAsync(
        HttpClient client,
        string source,
        object body,
        CancellationToken ct)
    {
        using var req = new HttpRequestMessage(HttpMethod.Post, $"/api/Source/{source}/query")
        {
            Content = JsonContent.Create(body)
        };
        req.Headers.Authorization = new AuthenticationHeaderValue("Bearer", InboundToken);
        var res = await client.SendAsync(req, ct);
        Assert.Equal(HttpStatusCode.OK, res.StatusCode);
        return JsonDocument.Parse(await res.Content.ReadAsStringAsync(ct));
    }
}
