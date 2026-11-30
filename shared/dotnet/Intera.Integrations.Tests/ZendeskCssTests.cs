using Intera.Common.Authentication;
using Intera.Common.Infrastructure.OAuth;
using Intera.Common.Infrastructure.Startup;
using Intera.Zendesk.Api.Clients;
using Intera.Zendesk.Api.Controllers;
using Intera.Zendesk.Api.Infrastructure;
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

public sealed class ZendeskCssTests
{
    private const string InboundToken = "zd-service-token";

    [Fact]
    public async Task Tickets_SideloadsMetricSetsOnlyWhenExplicitlyNamed_PushesSolvedClosedBounds_AndCapsShowMany()
    {
        var ct = TestContext.Current.CancellationToken;
        var tempDir = Path.Combine(Path.GetTempPath(), $"intera-zd-css-{Guid.NewGuid():N}");

        try
        {
            var searchCount = 1;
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
                              },
                              {
                                "id": 4206,
                                "subject": "Closed without status_updated_at",
                                "status": "closed",
                                "priority": "low",
                                "via": { "channel": "email" },
                                "created_at": "2026-11-18T08:00:00Z",
                                "updated_at": "2026-11-19T16:00:00Z"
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
                              },
                              {
                                "ticket_id": 4206,
                                "reply_time_in_minutes": { "calendar": null, "business": null },
                                "solved_at": "2026-11-18T10:00:00Z",
                                "status_updated_at": null
                              }
                            ],
                            "meta": { "has_more": false }
                          }
                          """
                        : """
                          {
                            "tickets": [
                              {
                                "id": 4204,
                                "subject": "Closed issue",
                                "status": "closed",
                                "via": { "channel": "voice" },
                                "created_at": "2026-11-18T08:00:00Z",
                                "updated_at": "2026-11-19T14:00:00Z"
                              }
                            ],
                            "meta": { "has_more": false }
                          }
                          """;
                    return Task.FromResult(StubHttpMessageHandler.Json(HttpStatusCode.OK, json));
                }

                if (url.Contains("/api/v2/search/export?", StringComparison.Ordinal))
                {
                    var items = string.Join(",", Enumerable.Range(4204, searchCount).Select(static id =>
                        $$"""{"id":{{id}},"subject":"Closed issue","status":"closed","via":{"channel":"voice"},"created_at":"2026-11-18T08:00:00Z","updated_at":"2026-11-19T14:00:00Z"}"""));
                    return Task.FromResult(StubHttpMessageHandler.Json(HttpStatusCode.OK, $$$"""{"results":[{{{items}}}],"meta":{"has_more":false}}"""));
                }

                if (url.Contains("/api/v2/tickets/show_many?", StringComparison.Ordinal))
                {
                    return Task.FromResult(StubHttpMessageHandler.Json(HttpStatusCode.OK, """
                        {
                          "tickets": [
                            { "id": 4204, "status": "closed" }
                          ],
                          "metric_sets": [
                            {
                              "ticket_id": 4204,
                              "reply_time_in_minutes": { "calendar": 12 },
                              "solved_at": "2026-11-18T09:00:00Z",
                              "status_updated_at": "2026-11-19T13:30:00Z"
                            }
                          ]
                        }
                        """));
                }

                throw new InvalidOperationException($"Unexpected upstream URL: {url}");
            });

            await using var app = await StartTestServerAsync(tempDir, upstream, maxFanoutTickets: 1, ct);
            using var client = app.GetTestClient();

            // 1. Whole-row passthrough read does NOT sideload metric_sets, and closed_at stays null (no updated_at fallback).
            var passthroughDoc = await PostQueryAsync(client, "tickets", new { top = 10 }, ct);
            Assert.DoesNotContain(upstream.RequestedUris, u => u!.Query.Contains("include=metric_sets", StringComparison.Ordinal));
            var passthroughRow = passthroughDoc.RootElement.GetProperty("data")[0];
            Assert.Equal("closed", passthroughRow.GetProperty("css_status").GetString());
            Assert.Equal(JsonValueKind.Null, passthroughRow.GetProperty("closed_at").ValueKind);

            // 2. Ordering by first_response_at explicitly names a metric date, sideloads metric_sets, and closed_at without status_updated_at is null.
            var orderedDoc = await PostQueryAsync(client, "tickets", new
            {
                order = new[] { new { field = "first_response_at", direction = "asc" }, new { field = "closed_at", direction = "asc" } }
            }, ct);
            Assert.Contains(upstream.RequestedUris, u => u!.Query.Contains("include=metric_sets", StringComparison.Ordinal));
            var rows = orderedDoc.RootElement.GetProperty("data");
            Assert.Equal(3, rows.GetArrayLength());

            var holdRow = rows.EnumerateArray().Single(r => r.GetProperty("ticket_id").GetString() == "4202");
            Assert.Equal("4202", holdRow.GetProperty("ticket_number").GetString());
            Assert.Equal("on_hold", holdRow.GetProperty("css_status").GetString());
            Assert.Equal("portal", holdRow.GetProperty("css_channel").GetString());
            Assert.Equal("2026-11-20T10:30:00Z", holdRow.GetProperty("first_response_at").GetDateTimeOffset().ToUniversalTime().ToString("yyyy-MM-ddTHH:mm:ssZ"));

            var closedRow = rows.EnumerateArray().Single(r => r.GetProperty("ticket_id").GetString() == "4204");
            Assert.Equal("2026-11-19T13:30:00Z", closedRow.GetProperty("closed_at").GetDateTimeOffset().ToUniversalTime().ToString("yyyy-MM-ddTHH:mm:ssZ"));

            var closedNoMetricTimestamp = rows.EnumerateArray().Single(r => r.GetProperty("ticket_id").GetString() == "4206");
            Assert.Equal(JsonValueKind.Null, closedNoMetricTimestamp.GetProperty("closed_at").ValueKind);

            // 3. Lower bound on solved_at pushes updated> bound to search/export and sideloads metric_sets via show_many.
            upstream.RequestedUris.Clear();
            var solvedWindowDoc = await PostQueryAsync(client, "tickets", new
            {
                filter = new { type = "condition", field = "solved_at", @operator = ">=", value = "2026-11-18" }
            }, ct);
            Assert.Contains(upstream.RequestedUris, u => u!.AbsolutePath.EndsWith("/api/v2/search/export", StringComparison.Ordinal) && u.Query.Contains("updated%3E2026-11-16", StringComparison.OrdinalIgnoreCase));
            Assert.Contains(upstream.RequestedUris, u => u!.AbsolutePath.EndsWith("/api/v2/tickets/show_many", StringComparison.Ordinal) && u.Query.Contains("include=metric_sets", StringComparison.Ordinal));
            Assert.Equal(1, solvedWindowDoc.RootElement.GetProperty("data").GetArrayLength());

            // 4. Exceeding MaxFanoutTickets show_many batches (102 tickets -> 2 batches > MaxFanoutTickets=1) is rejected with 400.
            searchCount = 102;
            using var overCapReq = new HttpRequestMessage(HttpMethod.Post, "/api/Source/tickets/query")
            {
                Content = JsonContent.Create(new
                {
                    filter = new { type = "condition", field = "closed_at", @operator = ">=", value = "2026-11-22" }
                })
            };
            overCapReq.Headers.Authorization = new AuthenticationHeaderValue("Bearer", InboundToken);
            using var overCapRes = await client.SendAsync(overCapReq, ct);
            Assert.Equal(HttpStatusCode.BadRequest, overCapRes.StatusCode);
            Assert.Contains("MaxFanoutTickets", await overCapRes.Content.ReadAsStringAsync(ct), StringComparison.Ordinal);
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
    public async Task TicketSla_Audits_Attachments_AndSatisfactionDeduplication_HandleEdgeCases()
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
                            { "id": 3, "ticket_id": 500, "metric": "reply_time", "instance_id": 1, "type": "breach", "time": "2026-11-24T11:00:00Z", "deleted": false },
                            { "id": 4, "ticket_id": 500, "metric": "reply_time", "instance_id": 1, "type": "fulfill", "time": "2026-11-24T10:40:00Z", "status": { "calendar": 40, "business": 40 } },

                            { "id": 10, "ticket_id": 504, "metric": "reply_time", "instance_id": 1, "type": "activate", "time": "2026-11-24T10:00:00Z" },
                            { "id": 11, "ticket_id": 504, "metric": "reply_time", "instance_id": 1, "type": "apply_sla", "time": "2026-11-24T10:00:00Z", "sla": { "target": 60, "business_hours": true, "policy": { "id": 10, "title": "VIP SLA" } } },
                            { "id": 12, "ticket_id": 504, "metric": "reply_time", "instance_id": 1, "type": "breach", "time": "2026-11-24T11:00:00Z", "deleted": false },
                            { "id": 13, "ticket_id": 504, "metric": "reply_time", "instance_id": 1, "type": "fulfill", "time": "2026-11-28T11:15:00Z", "status": { "calendar": 75, "business": 75 } },

                            { "id": 20, "ticket_id": 506, "metric": "reply_time", "instance_id": 1, "type": "apply_sla", "time": "2026-11-24T10:00:00Z", "sla": { "target": 60, "business_hours": true, "policy": { "id": 10, "title": "Cut-off start" } } },
                            { "id": 21, "ticket_id": 506, "metric": "reply_time", "instance_id": 1, "type": "fulfill", "time": "2026-11-24T10:30:00Z", "status": { "calendar": 90, "business": 90 } },

                            { "id": 30, "ticket_id": 502, "metric": "agent_work_time", "instance_id": 0, "type": "activate", "time": "2026-11-24T10:00:00Z" }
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
                            { "id": 299, "ticket_id": 500, "score": "offered", "comment": null, "created_at": "2026-11-24T09:00:00Z", "updated_at": "2026-11-24T09:00:00Z" },
                            { "id": 300, "ticket_id": 500, "score": "bad", "comment": "Initial", "created_at": "2026-11-24T10:00:00Z", "updated_at": "2026-11-24T10:00:00Z" },
                            { "id": 301, "ticket_id": 500, "score": "good", "comment": "Resolved well", "created_at": "2026-11-24T11:00:00Z", "updated_at": "2026-11-24T11:00:00Z" },
                            { "id": 302, "ticket_id": 502, "score": "bad", "comment": "Slow", "created_at": "2026-11-24T12:00:00Z", "updated_at": "2026-11-24T12:00:00Z" }
                          ],
                          "meta": { "has_more": false }
                        }
                        """));
                }

                throw new InvalidOperationException($"Unexpected upstream URL: {url}");
            });

            await using var app = await StartTestServerAsync(tempDir, upstream, maxFanoutTickets: 50, ct);
            using var client = app.GetTestClient();

            // 1. ticket_sla: future pre-scheduled breach (deleted: false) fulfilled early is NOT breached;
            //    breach <= completedAt IS breached; cycle 506 without activate is dropped; upper bound on started_at keeps Nov 28 fulfill.
            var slaDoc = await PostQueryAsync(client, "ticket_sla", new
            {
                filter = new { type = "condition", field = "started_at", @operator = "<", value = "2026-11-25" },
                order = new[] { new { field = "sla_id", direction = "asc" } }
            }, ct);
            var slaRows = slaDoc.RootElement.GetProperty("data");
            Assert.Equal(2, slaRows.GetArrayLength());

            Assert.Equal("500:reply_time:1", slaRows[0].GetProperty("sla_id").GetString());
            Assert.Equal(20m, slaRows[0].GetProperty("remaining_minutes").GetDecimal());
            Assert.False(slaRows[0].GetProperty("is_breached").GetBoolean());

            Assert.Equal("504:reply_time:1", slaRows[1].GetProperty("sla_id").GetString());
            Assert.Equal(-15m, slaRows[1].GetProperty("remaining_minutes").GetDecimal());
            Assert.True(slaRows[1].GetProperty("is_breached").GetBoolean());
            Assert.Equal("2026-11-28T11:15:00Z", slaRows[1].GetProperty("completed_at").GetDateTimeOffset().ToUniversalTime().ToString("yyyy-MM-ddTHH:mm:ssZ"));

            // 2. ticket_audits & ticket_attachments.
            var ticketFilter = new
            {
                filter = new { type = "condition", field = "ticket_id", @operator = "=", value = "500" }
            };
            var auditsDoc = await PostQueryAsync(client, "ticket_audits", ticketFilter, ct);
            Assert.Equal(2, auditsDoc.RootElement.GetProperty("data").GetArrayLength());

            var attDoc = await PostQueryAsync(client, "ticket_attachments", ticketFilter, ct);
            Assert.Equal(1, attDoc.RootElement.GetProperty("data").GetArrayLength());

            // 3. users & groups normalizers.
            var usersDoc = await PostQueryAsync(client, "users", new
            {
                filter = new { type = "condition", field = "css_role", @operator = "=", value = "customer" }
            }, ct);
            Assert.Contains(upstream.RequestedUris, u => u!.Query.Contains("role%5B%5D=end-user", StringComparison.OrdinalIgnoreCase));
            Assert.Equal(2, usersDoc.RootElement.GetProperty("data").GetArrayLength());

            var groupsDoc = await PostQueryAsync(client, "groups", new { top = 10 }, ct);
            Assert.Equal(2, groupsDoc.RootElement.GetProperty("data").GetArrayLength());

            // 4. satisfaction_ratings passes score=received and keeps only the latest received rating per ticket (500 -> good/100, 502 -> bad/0).
            var csatDoc = await PostQueryAsync(client, "satisfaction_ratings", new
            {
                order = new[] { new { field = "ticket_id", direction = "asc" } }
            }, ct);
            Assert.Contains(upstream.RequestedUris, u => u!.AbsolutePath.EndsWith("/api/v2/satisfaction_ratings", StringComparison.Ordinal) && u.Query.Contains("score=received", StringComparison.Ordinal));
            var csatRows = csatDoc.RootElement.GetProperty("data");
            Assert.Equal(2, csatRows.GetArrayLength());
            Assert.Equal("500", csatRows[0].GetProperty("ticket_id").GetString());
            Assert.Equal("301", csatRows[0].GetProperty("rating_id").GetString());
            Assert.Equal("good", csatRows[0].GetProperty("score").GetString());
            Assert.Equal(100m, csatRows[0].GetProperty("score_percent").GetDecimal());
            Assert.Equal("502", csatRows[1].GetProperty("ticket_id").GetString());
            Assert.Equal(0m, csatRows[1].GetProperty("score_percent").GetDecimal());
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
        int maxFanoutTickets,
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
                o.MaxFanoutTickets = maxFanoutTickets;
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
