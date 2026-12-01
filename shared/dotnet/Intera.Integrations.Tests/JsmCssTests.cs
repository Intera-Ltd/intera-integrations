using Intera.Common.Authentication;
using Intera.Common.Infrastructure.Atlassian;
using Intera.Common.Infrastructure.Caching;
using Intera.Common.Infrastructure.OAuth;
using Intera.Common.Infrastructure.Startup;
using Intera.JiraServiceManagement.Api.Clients;
using Intera.JiraServiceManagement.Api.Controllers;
using Intera.JiraServiceManagement.Api.Options;
using Intera.JiraServiceManagement.Api.Services;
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

public sealed class JsmCssTests
{
    private const string InboundToken = "jsm-service-token";

    private const string FieldCatalogJson = """
        [
          {
            "id": "customfield_10010",
            "key": "customfield_10010",
            "name": "Request Type",
            "custom": true,
            "searchable": true,
            "clauseNames": ["cf[10010]", "Request Type"],
            "schema": { "type": "sd-customerrequesttype", "custom": "com.atlassian.servicedesk:vp-origin", "customId": "10010" }
          },
          {
            "id": "customfield_10012",
            "key": "customfield_10012",
            "name": "Organizations",
            "custom": true,
            "searchable": true,
            "clauseNames": ["cf[10012]", "Organizations"],
            "schema": { "type": "array", "custom": "com.atlassian.servicedesk:sd-customer-organizations", "customId": "10012" }
          },
          {
            "id": "customfield_10014",
            "key": "customfield_10014",
            "name": "Request participants",
            "custom": true,
            "searchable": true,
            "clauseNames": ["cf[10014]", "Request participants"],
            "schema": { "type": "array", "custom": "com.atlassian.servicedesk:sd-request-participants", "customId": "10014" }
          },
          {
            "id": "customfield_10016",
            "key": "customfield_10016",
            "name": "Satisfaction",
            "custom": true,
            "searchable": true,
            "clauseNames": ["cf[10016]", "Satisfaction"],
            "schema": { "type": "sd-feedback", "custom": "com.atlassian.servicedesk:sd-request-feedback", "customId": "10016" }
          },
          {
            "id": "customfield_10018",
            "key": "customfield_10018",
            "name": "Satisfaction date",
            "custom": true,
            "searchable": true,
            "clauseNames": ["cf[10018]", "Satisfaction date"],
            "schema": { "type": "datetime", "custom": "com.atlassian.servicedesk:sd-request-feedback-date", "customId": "10018" }
          },
          {
            "id": "customfield_10020",
            "key": "customfield_10020",
            "name": "Time to first response",
            "custom": true,
            "searchable": true,
            "clauseNames": ["cf[10020]"],
            "schema": { "type": "sd-servicelevelagreement", "custom": "com.atlassian.servicedesk:sd-sla-field", "customId": "10020" }
          },
          {
            "id": "customfield_10022",
            "key": "customfield_10022",
            "name": "Time to resolution",
            "custom": true,
            "searchable": true,
            "clauseNames": ["cf[10022]"],
            "schema": { "type": "sd-servicelevelagreement", "custom": "com.atlassian.servicedesk:sd-sla-field", "customId": "10022" }
          },
          {
            "id": "customfield_10040",
            "key": "customfield_10040",
            "name": "Support Group",
            "custom": true,
            "searchable": true,
            "clauseNames": ["cf[10040]"],
            "schema": { "type": "group", "customId": "10040" }
          },
          {
            "id": "customfield_10042",
            "key": "customfield_10042",
            "name": "CRM Reference",
            "custom": true,
            "searchable": true,
            "clauseNames": ["cf[10042]"],
            "schema": { "type": "string", "customId": "10042" }
          }
        ]
        """;

    [Fact]
    public async Task BasicAuth_Tickets_SkipsChangelogOnUnrelatedAggregates_PopulatesClosedAtOnPassthrough_AndEnforcesQueueScopes()
    {
        var ct = TestContext.Current.CancellationToken;
        var tempDir = Path.Combine(Path.GetTempPath(), $"intera-jsm-basic-{Guid.NewGuid():N}");
        var changelogCalls = 0;
        var sawExperimentalHeader = false;
        var sawBasicAuth = false;

        try
        {
            var upstream = new StubHttpMessageHandler((request, _) =>
            {
                if (string.Equals(request.Headers.Authorization?.Scheme, "Basic", StringComparison.Ordinal))
                {
                    sawBasicAuth = true;
                }

                var url = request.RequestUri!.AbsoluteUri;
                if (url.Contains("/rest/servicedeskapi/", StringComparison.Ordinal))
                {
                    sawExperimentalHeader = request.Headers.TryGetValues("X-ExperimentalApi", out var vals)
                        && vals.Contains("opt-in", StringComparer.Ordinal);
                }

                if (url.EndsWith("/rest/api/3/field", StringComparison.Ordinal))
                {
                    return Task.FromResult(StubHttpMessageHandler.Json(HttpStatusCode.OK, FieldCatalogJson));
                }

                if (url.Contains("/rest/servicedeskapi/servicedesk?", StringComparison.Ordinal))
                {
                    return Task.FromResult(StubHttpMessageHandler.Json(HttpStatusCode.OK, """
                        {
                          "isLastPage": true,
                          "values": [
                            { "id": "2", "projectId": "10100", "projectKey": "SUP", "projectName": "Customer Support" }
                          ]
                        }
                        """));
                }

                if (url.Contains("/rest/api/3/project/search?", StringComparison.Ordinal))
                {
                    return Task.FromResult(StubHttpMessageHandler.Json(HttpStatusCode.OK, """
                        {
                          "isLast": true,
                          "values": [
                            { "id": "10100", "key": "SUP", "name": "Customer Support", "projectTypeKey": "service_desk", "lead": { "accountId": "u-admin", "displayName": "Lead Admin" } }
                          ]
                        }
                        """));
                }

                if (url.Contains("/rest/api/3/group/bulk?", StringComparison.Ordinal))
                {
                    return Task.FromResult(StubHttpMessageHandler.Json(HttpStatusCode.OK, """
                        {
                          "isLast": true,
                          "values": [
                            { "groupId": "grp-tier2", "name": "Tier 2 Support" }
                          ]
                        }
                        """));
                }

                if (url.EndsWith("/rest/api/3/search/jql", StringComparison.Ordinal))
                {
                    return Task.FromResult(StubHttpMessageHandler.Json(HttpStatusCode.OK, """
                        {
                          "isLast": true,
                          "issues": [
                            {
                              "id": "10482",
                              "key": "SUP-248",
                              "properties": {
                                "request.channel.type": { "value": "portal" }
                              },
                              "fields": {
                                "summary": "SIM Card Refill failed",
                                "description": {
                                  "type": "doc",
                                  "version": 1,
                                  "content": [{ "type": "paragraph", "content": [{ "type": "text", "text": "Cannot top up SIM." }] }]
                                },
                                "project": { "id": "10100", "key": "SUP" },
                                "status": { "id": "6", "name": "Closed", "statusCategory": { "key": "done" } },
                                "priority": { "id": "1", "name": "Highest" },
                                "issuetype": { "id": "10002", "name": "Service Request" },
                                "reporter": { "accountId": "u-cust-1", "displayName": "Alice Customer" },
                                "assignee": { "accountId": "u-agent-1", "displayName": "Bob Agent" },
                                "created": "2026-11-20T09:00:00.000+0000",
                                "updated": "2026-11-20T14:00:00.000+0000",
                                "duedate": "2026-11-25",
                                "resolutiondate": "2026-11-20T12:00:00.000+0000",
                                "labels": ["sim", "vip"],
                                "customfield_10010": {
                                  "_links": { "web": "https://acme.atlassian.net/servicedesk/customer/portal/2/SUP-248" },
                                  "requestType": { "id": "42", "name": "SIM Card Refill", "serviceDeskId": "2" }
                                },
                                "customfield_10012": [{ "id": "300", "name": "Acme Telecom" }],
                                "customfield_10014": [{ "accountId": "u-part-1", "displayName": "Charlie Observer", "active": true }],
                                "customfield_10020": {
                                  "id": "1",
                                  "name": "Time to first response",
                                  "completedCycles": [
                                    {
                                      "startTime": { "iso8601": "2026-11-20T09:00:00.000Z" },
                                      "stopTime": { "iso8601": "2026-11-20T09:18:00.000Z" },
                                      "goalDuration": { "millis": 1800000 },
                                      "elapsedTime": { "millis": 1080000 },
                                      "remainingTime": { "millis": 720000 },
                                      "breached": false
                                    }
                                  ]
                                },
                                "customfield_10040": { "name": "Tier 2 Support" },
                                "customfield_10042": "CRM-9902"
                              }
                            }
                          ]
                        }
                        """));
                }

                if (url.EndsWith("/rest/api/3/changelog/bulkfetch", StringComparison.Ordinal))
                {
                    Interlocked.Increment(ref changelogCalls);
                    return Task.FromResult(StubHttpMessageHandler.Json(HttpStatusCode.OK, """
                        {
                          "issueChangeLogs": [
                            {
                              "issueId": "10482",
                              "changeHistories": [
                                {
                                  "id": "9001",
                                  "created": "2026-11-20T13:45:00.000+0000",
                                  "author": { "accountId": "u-agent-1", "displayName": "Bob Agent" },
                                  "items": [
                                    { "field": "status", "fieldId": "status", "fromString": "Resolved", "toString": "Closed" }
                                  ]
                                }
                              ]
                            }
                          ]
                        }
                        """));
                }

                if (url.Contains("/rest/servicedeskapi/servicedesk/2/queue?", StringComparison.Ordinal))
                {
                    return Task.FromResult(StubHttpMessageHandler.Json(HttpStatusCode.OK, """
                        {
                          "isLastPage": true,
                          "values": [
                            { "id": "10", "name": "Open VIP", "jql": "status != Canceled ORDER BY created DESC", "fields": ["summary", "status"], "issueCount": 2 }
                          ]
                        }
                        """));
                }

                if (url.Contains("/rest/servicedeskapi/servicedesk/2/queue/10/issue?", StringComparison.Ordinal))
                {
                    return Task.FromResult(StubHttpMessageHandler.Json(HttpStatusCode.OK, """
                        {
                          "isLastPage": true,
                          "values": [
                            { "id": "10482", "key": "SUP-248" },
                            { "id": "10999", "key": "SUP-999" }
                          ]
                        }
                        """));
                }

                return Task.FromResult(StubHttpMessageHandler.Json(HttpStatusCode.NotFound, "{}"));
            });

            await using var app = await StartAppAsync(
                tempDir,
                upstream,
                o =>
                {
                    o.SiteUrl = "https://acme.atlassian.net";
                    o.Email = "bot@example.com";
                    o.ApiToken = "basic-secret-token";
                    o.GroupField = "Support Group";
                    o.ExternalReferenceField = "customfield_10042";
                },
                ct);
            using var client = app.GetTestClient();

            // 1. Aggregate query that does not touch closed_at / solved_at skips changelog bulkfetch.
            using var aggDoc = await PostQueryAsync(
                client,
                "tickets",
                new
                {
                    result = new
                    {
                        expressions = new object[]
                        {
                            new { alias = "css_status", expression = new { type = "field", field = "css_status" } },
                            new { alias = "cnt", expression = new { type = "aggregate", action = "count" } }
                        },
                        groupBy = new[] { "css_status" }
                    }
                },
                ct);
            Assert.Equal(0, changelogCalls);
            Assert.Equal(1m, aggDoc.RootElement.GetProperty("data")[0].GetProperty("cnt").GetDecimal());
            Assert.True(sawBasicAuth);
            Assert.True(sawExperimentalHeader);

            // 2. Whole-row passthrough query on tickets DOES sideload status changelog so closed_at is populated.
            using var passthroughDoc = await PostQueryAsync(client, "tickets", new { top = 10 }, ct);
            Assert.Equal(1, changelogCalls);

            var ticket = passthroughDoc.RootElement.GetProperty("data")[0];
            Assert.Equal("10482", ticket.GetProperty("ticket_id").GetString());
            Assert.Equal("SUP-248", ticket.GetProperty("ticket_number").GetString());
            Assert.Equal("closed", ticket.GetProperty("css_status").GetString());
            Assert.Equal("Closed", ticket.GetProperty("status_name").GetString());
            Assert.Equal("urgent", ticket.GetProperty("css_priority").GetString());
            Assert.Equal("42", ticket.GetProperty("request_type_id").GetString());
            Assert.Equal("portal", ticket.GetProperty("css_channel").GetString());
            Assert.Equal("300", ticket.GetProperty("organization_id").GetString());
            Assert.Equal("grp-tier2", ticket.GetProperty("group_id").GetString());
            Assert.Equal("CRM-9902", ticket.GetProperty("external_reference").GetString());
            Assert.Equal("sim, vip", ticket.GetProperty("tags").GetString());
            Assert.Equal("https://acme.atlassian.net/browse/SUP-248", ticket.GetProperty("ticket_url").GetString());
            Assert.Equal(DateTimeOffset.Parse("2026-11-20T09:18:00Z"), ticket.GetProperty("first_response_at").GetDateTimeOffset());
            Assert.Equal(DateTimeOffset.Parse("2026-11-20T13:45:00Z"), ticket.GetProperty("closed_at").GetDateTimeOffset());

            // 3. Companion M:N sources & JQL scope enforcement on queues + queue_tickets.
            using var tOrgs = await PostQueryAsync(client, "ticket_organizations", new { top = 10 }, ct);
            Assert.Equal("10482:300", tOrgs.RootElement.GetProperty("data")[0].GetProperty("ticket_organization_id").GetString());

            using var tParts = await PostQueryAsync(client, "ticket_participants", new { top = 10 }, ct);
            Assert.Equal("u-part-1", tParts.RootElement.GetProperty("data")[0].GetProperty("user_id").GetString());

            using var unscopedQueues = await PostQueryAsync(client, "queues", new { top = 10 }, ct);
            Assert.Equal("2:10", unscopedQueues.RootElement.GetProperty("data")[0].GetProperty("queue_id").GetString());
            Assert.Equal(2m, unscopedQueues.RootElement.GetProperty("data")[0].GetProperty("issue_count").GetDecimal());

            using var unscopedQTickets = await PostQueryAsync(client, "queue_tickets", new { top = 10 }, ct);
            Assert.Equal(2, unscopedQTickets.RootElement.GetProperty("data").GetArrayLength());

            var scopeHeaders = new Dictionary<string, string> { ["X-Jsm-Jql-Scope"] = Uri.EscapeDataString("labels = vip") };
            using var scopedQueues = await PostQueryAsync(client, "queues", new { top = 10 }, ct, headers: scopeHeaders);
            Assert.Equal(1m, scopedQueues.RootElement.GetProperty("data")[0].GetProperty("issue_count").GetDecimal());

            using var scopedQTickets = await PostQueryAsync(client, "queue_tickets", new { top = 10 }, ct, headers: scopeHeaders);
            Assert.Equal(1, scopedQTickets.RootElement.GetProperty("data").GetArrayLength());
            Assert.Equal("2:10:10482", scopedQTickets.RootElement.GetProperty("data")[0].GetProperty("queue_ticket_id").GetString());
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
    public async Task Slas_Metrics_Events_Comments_Attachments_AndSatisfaction_MatchCssContractRules()
    {
        var ct = TestContext.Current.CancellationToken;
        var tempDir = Path.Combine(Path.GetTempPath(), $"intera-jsm-css-{Guid.NewGuid():N}");
        var capturedJqls = new List<string>();

        try
        {
            var upstream = new StubHttpMessageHandler(async (request, token) =>
            {
                var url = request.RequestUri!.AbsoluteUri;
                if (url.EndsWith("/rest/api/3/field", StringComparison.Ordinal))
                {
                    return StubHttpMessageHandler.Json(HttpStatusCode.OK, FieldCatalogJson);
                }

                if (url.EndsWith("/rest/api/3/status", StringComparison.Ordinal))
                {
                    return StubHttpMessageHandler.Json(HttpStatusCode.OK, """
                        [
                          { "id": "10025", "name": "Work in progress", "statusCategory": { "id": "4", "key": "indeterminate", "name": "In Progress" } },
                          { "id": "10026", "name": "Completed Request", "statusCategory": { "id": "3", "key": "done", "name": "Done" } }
                        ]
                        """);
                }

                if (url.Contains("/rest/servicedeskapi/servicedesk?", StringComparison.Ordinal))
                {
                    return StubHttpMessageHandler.Json(HttpStatusCode.OK, """
                        { "isLastPage": true, "values": [{ "id": "2", "projectId": "10100", "projectKey": "SUP", "projectName": "Support" }] }
                        """);
                }

                if (url.Contains("/rest/api/3/project/search?", StringComparison.Ordinal))
                {
                    return StubHttpMessageHandler.Json(HttpStatusCode.OK, """
                        { "isLast": true, "values": [{ "id": "10100", "key": "SUP", "name": "Support", "projectTypeKey": "service_desk" }] }
                        """);
                }

                if (url.EndsWith("/rest/api/3/search/jql", StringComparison.Ordinal))
                {
                    var reqJson = await request.Content!.ReadAsStringAsync(token).ConfigureAwait(false);
                    using var reqDoc = JsonDocument.Parse(reqJson);
                    capturedJqls.Add(reqDoc.RootElement.GetProperty("jql").GetString() ?? string.Empty);

                    return StubHttpMessageHandler.Json(HttpStatusCode.OK, """
                        {
                          "isLast": true,
                          "issues": [
                            {
                              "id": "2001",
                              "key": "SUP-10",
                              "properties": {
                                "request.channel.type": { "value": "email" },
                                "service-request-feedback-comment": { "value": { "comment": "Great help!" } }
                              },
                              "fields": {
                                "project": { "id": "10100", "key": "SUP" },
                                "status": { "id": "10026", "name": "Completed Request", "statusCategory": { "key": "done" } },
                                "reporter": { "accountId": "u-cust-1", "displayName": "Alice" },
                                "assignee": { "accountId": "u-agent-2", "displayName": "Agent Two" },
                                "created": "2026-11-20T10:00:00.000+0000",
                                "updated": "2026-12-15T10:00:00.000+0000",
                                "resolutiondate": "2026-11-20T13:00:00.000+0000",
                                "comment": {
                                  "comments": [
                                    {
                                      "id": "c-1",
                                      "author": { "accountId": "u-agent-1" },
                                      "jsdPublic": true,
                                      "created": "2026-11-20T10:15:00.000+0000",
                                      "updated": "2026-11-20T10:20:00.000+0000"
                                    },
                                    {
                                      "id": "c-2",
                                      "author": { "accountId": "u-agent-2" },
                                      "jsdPublic": false,
                                      "created": "2026-11-20T11:00:00.000+0000",
                                      "updated": "2026-11-20T11:00:00.000+0000"
                                    }
                                  ]
                                },
                                "customfield_10016": { "rating": 4 },
                                "customfield_10018": "2026-11-20T14:00:00.000+0000",
                                "customfield_10020": {
                                  "id": "sla-fr",
                                  "name": "Time to first response",
                                  "completedCycles": [
                                    {
                                      "startTime": { "iso8601": "2026-11-20T10:00:00.000Z" },
                                      "stopTime": { "iso8601": "2026-11-20T10:15:00.000Z" },
                                      "goalDuration": { "millis": 1800000 },
                                      "elapsedTime": { "millis": 900000 },
                                      "remainingTime": { "millis": 900000 },
                                      "breached": false
                                    }
                                  ]
                                },
                                "customfield_10022": {
                                  "id": "sla-res",
                                  "name": "Time to resolution",
                                  "completedCycles": [
                                    {
                                      "startTime": { "iso8601": "2026-11-20T10:00:00.000Z" },
                                      "stopTime": { "iso8601": "2026-11-20T11:00:00.000Z" },
                                      "goalDuration": { "millis": 7200000 },
                                      "elapsedTime": { "millis": 3000000 },
                                      "remainingTime": { "millis": 4200000 },
                                      "breached": false
                                    },
                                    {
                                      "startTime": { "iso8601": "2026-11-20T11:30:00.000Z" },
                                      "stopTime": { "iso8601": "2026-11-20T13:00:00.000Z" },
                                      "goalDuration": { "millis": 7200000 },
                                      "elapsedTime": { "millis": 5400000 },
                                      "remainingTime": { "millis": -1200000 },
                                      "breached": true
                                    }
                                  ],
                                  "ongoingCycle": {
                                    "startTime": { "iso8601": "2026-11-20T13:10:00.000Z" },
                                    "goalDuration": { "millis": 3600000 },
                                    "elapsedTime": { "millis": 600000 },
                                    "remainingTime": { "millis": 3000000 },
                                    "breached": false,
                                    "paused": true
                                  }
                                }
                              }
                            }
                          ]
                        }
                        """);
                }

                if (url.EndsWith("/rest/api/3/changelog/bulkfetch", StringComparison.Ordinal))
                {
                    return StubHttpMessageHandler.Json(HttpStatusCode.OK, """
                        {
                          "issueChangeLogs": [
                            {
                              "issueId": "2001",
                              "changeHistories": [
                                {
                                  "id": "501",
                                  "created": "2026-11-20T10:30:00.000+0000",
                                  "author": { "accountId": "u-agent-1" },
                                  "items": [
                                    { "field": "assignee", "fieldId": "assignee", "from": "u-agent-1", "fromString": "Agent One", "to": "u-agent-2", "toString": "Agent Two" },
                                    { "field": "status", "fieldId": "status", "from": "10025", "fromString": "Work in progress", "toString": "Waiting for customer" }
                                  ]
                                },
                                {
                                  "id": "502",
                                  "created": "2026-11-20T11:00:00.000+0000",
                                  "author": { "accountId": "u-agent-2" },
                                  "items": [
                                    { "field": "status", "fieldId": "status", "fromString": "Waiting for customer", "to": "10026", "toString": "Completed Request" }
                                  ]
                                },
                                {
                                  "id": "503",
                                  "created": "2026-11-20T11:30:00.000+0000",
                                  "author": { "accountId": "u-cust-1" },
                                  "items": [
                                    { "field": "status", "fieldId": "status", "from": "10026", "fromString": "Completed Request", "toString": "On hold" }
                                  ]
                                },
                                {
                                  "id": "504",
                                  "created": "2026-11-20T13:00:00.000+0000",
                                  "author": { "accountId": "u-agent-2" },
                                  "items": [
                                    { "field": "status", "fieldId": "status", "fromString": "On hold", "to": "10026", "toString": "Completed Request" }
                                  ]
                                }
                              ]
                            }
                          ]
                        }
                        """);
                }

                if (url.Contains("/rest/servicedeskapi/request/2001/comment?", StringComparison.Ordinal))
                {
                    return StubHttpMessageHandler.Json(HttpStatusCode.OK, """
                        {
                          "isLastPage": true,
                          "values": [
                            {
                              "id": "c-1",
                              "body": "Public reply to customer",
                              "public": true,
                              "author": { "accountId": "u-agent-1", "displayName": "Agent One" },
                              "created": { "iso8601": "2026-11-20T10:15:00.000Z" },
                              "attachments": { "values": [{ "id": "att-99" }] }
                            },
                            {
                              "id": "c-2",
                              "body": "Internal escalation note",
                              "public": false,
                              "author": { "accountId": "u-agent-2", "displayName": "Agent Two" },
                              "created": { "iso8601": "2026-11-20T11:00:00.000Z" }
                            }
                          ]
                        }
                        """);
                }

                if (url.Contains("/rest/servicedeskapi/request/2001/attachment?", StringComparison.Ordinal))
                {
                    return StubHttpMessageHandler.Json(HttpStatusCode.OK, """
                        {
                          "isLastPage": true,
                          "values": [
                            {
                              "id": "att-99",
                              "filename": "trace.log",
                              "mimeType": "text/plain",
                              "size": 2048,
                              "created": { "iso8601": "2026-11-20T10:15:00.000Z" },
                              "_links": {
                                "content": "https://user:pass@acme.atlassian.net/rest/api/3/attachment/content/att-99?api_token=LEAKED&version=2"
                              }
                            }
                          ]
                        }
                        """);
                }

                return StubHttpMessageHandler.Json(HttpStatusCode.NotFound, "{}");
            });

            await using var app = await StartAppAsync(
                tempDir,
                upstream,
                o =>
                {
                    o.SiteUrl = "https://acme.atlassian.net";
                    o.Email = "bot@example.com";
                    o.ApiToken = "basic-secret";
                },
                ct);
            using var client = app.GetTestClient();

            // 1. SLA cycles: 1 completed on first response + 2 completed + 1 ongoing on resolution = 4 rows.
            using var slasDoc = await PostQueryAsync(client, "ticket_slas", new { top = 20 }, ct);
            var slas = slasDoc.RootElement.GetProperty("data");
            Assert.Equal(4, slas.GetArrayLength());
            Assert.Equal(30m, slas[0].GetProperty("target_minutes").GetDecimal());
            Assert.Equal(15m, slas[0].GetProperty("elapsed_minutes").GetDecimal());
            Assert.True(slas[2].GetProperty("is_breached").GetBoolean());
            Assert.Equal("2001:sla-res:ongoing", slas[3].GetProperty("sla_id").GetString());
            Assert.Equal(JsonValueKind.Null, slas[3].GetProperty("completed_at").ValueKind);

            // 2. Ticket metrics: stations, reopens, replies, SLA business minutes, and status-timeline calendar buckets.
            using var metricsDoc = await PostQueryAsync(client, "ticket_metrics", new { top = 10 }, ct);
            var metric = metricsDoc.RootElement.GetProperty("data")[0];
            Assert.Equal(2m, metric.GetProperty("assignee_stations").GetDecimal());
            Assert.Equal(1m, metric.GetProperty("reopens").GetDecimal());
            Assert.Equal(1m, metric.GetProperty("replies").GetDecimal());
            Assert.Equal(15m, metric.GetProperty("reply_time_business_minutes").GetDecimal());
            Assert.Equal(15m, metric.GetProperty("reply_time_calendar_minutes").GetDecimal());
            Assert.Equal(50m, metric.GetProperty("first_resolution_business_minutes").GetDecimal());
            Assert.Equal(140m, metric.GetProperty("full_resolution_business_minutes").GetDecimal());
            Assert.Equal(60m, metric.GetProperty("first_resolution_calendar_minutes").GetDecimal());
            Assert.Equal(180m, metric.GetProperty("full_resolution_calendar_minutes").GetDecimal());
            Assert.Equal(30m, metric.GetProperty("requester_wait_calendar_minutes").GetDecimal());
            Assert.Equal(30m, metric.GetProperty("agent_wait_calendar_minutes").GetDecimal());
            Assert.Equal(90m, metric.GetProperty("on_hold_calendar_minutes").GetDecimal());

            // 3. Flattened changelog events: 5 items across 4 histories.
            using var eventsDoc = await PostQueryAsync(client, "ticket_events", new { top = 20 }, ct);
            var events = eventsDoc.RootElement.GetProperty("data");
            Assert.Equal(5, events.GetArrayLength());
            Assert.Equal("501:0", events[0].GetProperty("event_id").GetString());
            Assert.Equal("assignment_change", events[0].GetProperty("event_type").GetString());
            Assert.Equal("501:1", events[1].GetProperty("event_id").GetString());
            Assert.Equal("status_change", events[1].GetProperty("event_type").GetString());

            // 4. Comments (public + internal, enriched updated_at from inline Jira search).
            using var commentsDoc = await PostQueryAsync(client, "ticket_comments", new { top = 10 }, ct);
            var comments = commentsDoc.RootElement.GetProperty("data");
            Assert.Equal(2, comments.GetArrayLength());
            Assert.True(comments[0].GetProperty("is_public").GetBoolean());
            Assert.False(comments[1].GetProperty("is_public").GetBoolean());
            Assert.Equal("email", comments[0].GetProperty("css_channel").GetString());
            Assert.Equal(DateTimeOffset.Parse("2026-11-20T10:20:00Z"), comments[0].GetProperty("updated_at").GetDateTimeOffset());

            // 5. Attachments: linked to comment c-1 and sanitized download_url (no userinfo or api_token).
            using var attDoc = await PostQueryAsync(client, "ticket_attachments", new { top = 10 }, ct);
            var att = attDoc.RootElement.GetProperty("data")[0];
            Assert.Equal("c-1", att.GetProperty("comment_id").GetString());
            var downloadUrl = att.GetProperty("download_url").GetString()!;
            Assert.DoesNotContain("LEAKED", downloadUrl, StringComparison.Ordinal);
            Assert.DoesNotContain("user:pass", downloadUrl, StringComparison.Ordinal);
            Assert.Equal("https://acme.atlassian.net/rest/api/3/attachment/content/att-99?version=2", downloadUrl);

            // 6. CSAT: 4 stars -> score_percent = 75, css_rating = good, feedback property comment preserved,
            // and upper bound on source_updated_at is NOT pushed to JQL `updated <=` (ticket updated later in Dec still returned).
            capturedJqls.Clear();
            using var csatDoc = await PostQueryAsync(
                client,
                "satisfaction_ratings",
                new
                {
                    filter = new
                    {
                        type = "condition",
                        field = "source_updated_at",
                        operator_ = "<=",
                        value = "2026-11-25T00:00:00Z"
                    }
                },
                ct,
                replaceOperatorKey: true);
            Assert.Single(capturedJqls);
            Assert.DoesNotContain("updated <=", capturedJqls[0], StringComparison.OrdinalIgnoreCase);

            var csat = csatDoc.RootElement.GetProperty("data")[0];
            Assert.Equal(4m, csat.GetProperty("raw_rating").GetDecimal());
            Assert.Equal(75m, csat.GetProperty("score_percent").GetDecimal());
            Assert.Equal("good", csat.GetProperty("css_rating").GetString());
            Assert.Equal("Great help!", csat.GetProperty("comment").GetString());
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
    public async Task OAuthGateway_Users_ResolvesPermissionsBasedRoles_MapsCustomerOrganizations_AndBuildsRequestTypeCategories()
    {
        var ct = TestContext.Current.CancellationToken;
        var tempDir = Path.Combine(Path.GetTempPath(), $"intera-jsm-oauth-{Guid.NewGuid():N}");

        try
        {
            var upstream = new StubHttpMessageHandler((request, _) =>
            {
                var url = request.RequestUri!.AbsoluteUri;
                if (url.EndsWith("/oauth/token/accessible-resources", StringComparison.Ordinal))
                {
                    return Task.FromResult(StubHttpMessageHandler.Json(HttpStatusCode.OK, """
                        [{ "id": "cloud-1", "url": "https://acme.atlassian.net", "name": "Acme", "scopes": ["read:servicedesk-request", "read:jira-work"] }]
                        """));
                }

                if (url.Contains("/ex/jira/cloud-1/rest/servicedeskapi/servicedesk?", StringComparison.Ordinal))
                {
                    return Task.FromResult(StubHttpMessageHandler.Json(HttpStatusCode.OK, """
                        { "isLastPage": true, "values": [{ "id": "2", "projectId": "10100", "projectKey": "SUP", "projectName": "Support" }] }
                        """));
                }

                if (url.Contains("/ex/jira/cloud-1/rest/api/3/project/search?", StringComparison.Ordinal))
                {
                    return Task.FromResult(StubHttpMessageHandler.Json(HttpStatusCode.OK, """
                        {
                          "isLast": true,
                          "values": [{ "id": "10100", "key": "SUP", "name": "Support", "projectTypeKey": "service_desk", "lead": { "accountId": "u-admin", "displayName": "Project Admin" } }]
                        }
                        """));
                }

                if (url.Contains("/ex/jira/cloud-1/rest/api/3/user/assignable/multiProjectSearch?", StringComparison.Ordinal))
                {
                    var body = url.Contains("startAt=0", StringComparison.Ordinal)
                        ? """[{ "accountId": "u-agent", "displayName": "Verified Agent" }]"""
                        : "[]";
                    return Task.FromResult(StubHttpMessageHandler.Json(HttpStatusCode.OK, body));
                }

                if (url.EndsWith("/ex/jira/cloud-1/rest/api/3/project/10100/role", StringComparison.Ordinal))
                {
                    return Task.FromResult(StubHttpMessageHandler.Json(HttpStatusCode.OK, "{}"));
                }

                if (url.Contains("/ex/jira/cloud-1/rest/servicedeskapi/servicedesk/2/customer?", StringComparison.Ordinal))
                {
                    return Task.FromResult(StubHttpMessageHandler.Json(HttpStatusCode.OK, """{ "isLastPage": true, "values": [] }"""));
                }

                if (url.Contains("/ex/jira/cloud-1/rest/servicedeskapi/organization?", StringComparison.Ordinal))
                {
                    return Task.FromResult(StubHttpMessageHandler.Json(HttpStatusCode.OK, """
                        { "isLastPage": true, "values": [{ "id": "org-7", "name": "Beta Logistics", "details": { "domain": "beta.example" } }] }
                        """));
                }

                if (url.Contains("/ex/jira/cloud-1/rest/servicedeskapi/organization/org-7/user?", StringComparison.Ordinal))
                {
                    return Task.FromResult(StubHttpMessageHandler.Json(HttpStatusCode.OK, """
                        { "isLastPage": true, "values": [{ "accountId": "u-cust", "displayName": "Portal Customer", "emailAddress": "cust@beta.example", "active": true }] }
                        """));
                }

                if (url.Contains("/ex/jira/cloud-1/rest/api/3/users/search?", StringComparison.Ordinal))
                {
                    var body = url.Contains("startAt=0", StringComparison.Ordinal)
                        ? """
                          [
                            { "accountId": "u-admin", "displayName": "Project Admin", "accountType": "atlassian", "active": true },
                            { "accountId": "u-agent", "displayName": "Verified Agent", "accountType": "atlassian", "active": true },
                            { "accountId": "u-dev", "displayName": "Software Developer", "accountType": "atlassian", "active": true }
                          ]
                          """
                        : "[]";
                    return Task.FromResult(StubHttpMessageHandler.Json(HttpStatusCode.OK, body));
                }

                if (url.Contains("/ex/jira/cloud-1/rest/servicedeskapi/servicedesk/2/requesttype?", StringComparison.Ordinal))
                {
                    return Task.FromResult(StubHttpMessageHandler.Json(HttpStatusCode.OK, """
                        {
                          "isLastPage": true,
                          "values": [
                            { "id": "72", "name": "Billing Inquiry", "description": "Invoice questions", "groupIds": ["g-bill"] }
                          ]
                        }
                        """));
                }

                if (url.Contains("/ex/jira/cloud-1/rest/servicedeskapi/servicedesk/2/requesttypegroup?", StringComparison.Ordinal))
                {
                    return Task.FromResult(StubHttpMessageHandler.Json(HttpStatusCode.OK, """
                        { "isLastPage": true, "values": [{ "id": "g-bill", "name": "Billing & Accounts" }] }
                        """));
                }

                return Task.FromResult(StubHttpMessageHandler.Json(HttpStatusCode.NotFound, "{}"));
            });

            await using var app = await StartAppAsync(
                tempDir,
                upstream,
                o =>
                {
                    o.ClientId = "oauth-client";
                    o.ClientSecret = "oauth-secret";
                },
                ct,
                seedOAuthToken: true);
            using var client = app.GetTestClient();

            // 1. Users: Software Developer (`accountType = atlassian`, not assignable/team) MUST be `other`, NOT `agent`.
            using var usersDoc = await PostQueryAsync(client, "users", new { top = 20 }, ct);
            var byUser = usersDoc.RootElement.GetProperty("data").EnumerateArray()
                .ToDictionary(static u => u.GetProperty("user_id").GetString()!, static u => u);

            Assert.Equal("admin", byUser["u-admin"].GetProperty("css_role").GetString());
            Assert.Equal("agent", byUser["u-agent"].GetProperty("css_role").GetString());
            Assert.Equal("other", byUser["u-dev"].GetProperty("css_role").GetString());
            Assert.Equal("customer", byUser["u-cust"].GetProperty("css_role").GetString());
            Assert.Equal("org-7", byUser["u-cust"].GetProperty("organization_id").GetString());

            // 2. Organizations & Request types with resolved portal group category.
            using var orgsDoc = await PostQueryAsync(client, "organizations", new { top = 10 }, ct);
            Assert.Equal("beta.example", orgsDoc.RootElement.GetProperty("data")[0].GetProperty("domain").GetString());

            using var rtDoc = await PostQueryAsync(client, "request_types", new { top = 10 }, ct);
            var rt = rtDoc.RootElement.GetProperty("data")[0];
            Assert.Equal("72", rt.GetProperty("request_type_id").GetString());
            Assert.Equal("Billing & Accounts", rt.GetProperty("category").GetString());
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
    public async Task ErrorPropagation_ScopeMismatch401_AndGrantCacheIsolation()
    {
        var ct = TestContext.Current.CancellationToken;
        var tempDir = Path.Combine(Path.GetTempPath(), $"intera-jsm-errors-{Guid.NewGuid():N}");
        var tokenRefreshCalls = 0;
        var statusFetchCalls = 0;
        var returnScopeMismatchOnGroups = false;

        try
        {
            var upstream = new StubHttpMessageHandler(async (request, token) =>
            {
                var url = request.RequestUri!.AbsoluteUri;
                if (url.EndsWith("/oauth/token", StringComparison.Ordinal))
                {
                    var body = await request.Content!.ReadAsStringAsync(token).ConfigureAwait(false);
                    if (body.Contains("refresh_token", StringComparison.Ordinal))
                    {
                        Interlocked.Increment(ref tokenRefreshCalls);
                    }

                    return StubHttpMessageHandler.Json(HttpStatusCode.OK, """
                        { "access_token": "oauth-acc-2", "refresh_token": "oauth-ref-2", "expires_in": 3600, "token_type": "Bearer", "scope": "read:servicedesk-request read:jira-work" }
                        """);
                }

                if (url.EndsWith("/oauth/token/accessible-resources", StringComparison.Ordinal))
                {
                    return StubHttpMessageHandler.Json(HttpStatusCode.OK, """
                        [{ "id": "cloud-1", "url": "https://acme.atlassian.net", "name": "Acme", "scopes": ["read:servicedesk-request", "read:jira-work"] }]
                        """);
                }

                if (url.EndsWith("/ex/jira/cloud-1/rest/api/3/status", StringComparison.Ordinal))
                {
                    var call = Interlocked.Increment(ref statusFetchCalls);
                    return StubHttpMessageHandler.Json(HttpStatusCode.OK, $$$"""
                        [{ "id": "1", "name": "Status-{{{call}}}", "statusCategory": { "id": "2", "key": "new", "name": "To Do" } }]
                        """);
                }

                if (url.Contains("/ex/jira/cloud-1/rest/api/3/group/bulk?", StringComparison.Ordinal) && returnScopeMismatchOnGroups)
                {
                    return StubHttpMessageHandler.Json(HttpStatusCode.Unauthorized, """
                        { "code": 401, "message": "Unauthorized; scope does not match" }
                        """);
                }

                if (url.Contains("/ex/jira/cloud-1/rest/servicedeskapi/servicedesk?", StringComparison.Ordinal))
                {
                    return StubHttpMessageHandler.Json(HttpStatusCode.OK, """
                        { "isLastPage": true, "values": [{ "id": "2", "projectId": "10100", "projectKey": "SUP", "projectName": "Support" }] }
                        """);
                }

                if (url.Contains("/ex/jira/cloud-1/rest/api/3/project/search?", StringComparison.Ordinal))
                {
                    return StubHttpMessageHandler.Json(HttpStatusCode.OK, """
                        { "isLast": true, "values": [{ "id": "10100", "key": "SUP", "name": "Support", "projectTypeKey": "service_desk" }] }
                        """);
                }

                if (url.EndsWith("/ex/jira/cloud-1/rest/api/3/search/jql", StringComparison.Ordinal))
                {
                    return StubHttpMessageHandler.Json(HttpStatusCode.OK, """
                        { "isLast": true, "issues": [{ "id": "10404", "key": "SUP-404", "fields": { "project": { "id": "10100", "key": "SUP" }, "updated": "2026-11-20T10:00:00.000+0000" } }] }
                        """);
                }

                if (url.Contains("/ex/jira/cloud-1/rest/servicedeskapi/request/10404/comment?", StringComparison.Ordinal))
                {
                    return StubHttpMessageHandler.Json(HttpStatusCode.BadRequest, """
                        { "errorMessage": "Invalid parameter on request 10404" }
                        """);
                }

                return StubHttpMessageHandler.Json(HttpStatusCode.NotFound, "{}");
            });

            await using var app = await StartAppAsync(
                tempDir,
                upstream,
                o =>
                {
                    o.ClientId = "oauth-client";
                    o.ClientSecret = "oauth-secret";
                },
                ct,
                seedOAuthToken: true);
            using var client = app.GetTestClient();

            // 1. 400 on /request/10404/comment must NOT be swallowed as a 404 by TryGetServiceDeskPagedAsync.
            using (var badReq = new HttpRequestMessage(HttpMethod.Post, "/api/Source/ticket_comments/query")
            {
                Content = new StringContent("{}", System.Text.Encoding.UTF8, "application/json")
            })
            {
                badReq.Headers.Authorization = new AuthenticationHeaderValue("Bearer", InboundToken);
                using var badRes = await client.SendAsync(badReq, ct);
                Assert.Equal(HttpStatusCode.BadRequest, badRes.StatusCode);
            }

            // 2. 401 "scope does not match" surfaces as 401 without rotating the OAuth refresh token.
            returnScopeMismatchOnGroups = true;
            using (var scopeReq = new HttpRequestMessage(HttpMethod.Post, "/api/Source/groups/query")
            {
                Content = new StringContent("{}", System.Text.Encoding.UTF8, "application/json")
            })
            {
                scopeReq.Headers.Authorization = new AuthenticationHeaderValue("Bearer", InboundToken);
                using var scopeRes = await client.SendAsync(scopeReq, ct);
                Assert.Equal(HttpStatusCode.Unauthorized, scopeRes.StatusCode);
                Assert.Equal(0, tokenRefreshCalls);
            }

            // 3. Cached responses under the old OAuth grant are bypassed once a new authorization code is exchanged.
            using var firstStatus = await PostQueryAsync(client, "statuses", new { top = 10 }, ct);
            Assert.Equal("Status-1", firstStatus.RootElement.GetProperty("data")[0].GetProperty("name").GetString());
            Assert.Equal(1, statusFetchCalls);

            using var cachedStatus = await PostQueryAsync(client, "statuses", new { top = 10 }, ct);
            Assert.Equal("Status-1", cachedStatus.RootElement.GetProperty("data")[0].GetProperty("name").GetString());
            Assert.Equal(1, statusFetchCalls);

            var tokenSvc = app.Services.GetRequiredService<AtlassianTokenService<JsmOptions>>();
            await tokenSvc.RegisterRedirectUriAsync("https://core.example.com/api/webhooks/jsm", ct);
            var authUrl = await tokenSvc.BuildAuthorizationUrlAsync(ct);
            var state = System.Web.HttpUtility.ParseQueryString(new Uri(authUrl).Query)["state"]!;
            await tokenSvc.ExchangeAuthorizationCodeAsync("new-auth-code", state, ct);

            using var postReauthStatus = await PostQueryAsync(client, "statuses", new { top = 10 }, ct);
            Assert.Equal("Status-2", postReauthStatus.RootElement.GetProperty("data")[0].GetProperty("name").GetString());
            Assert.Equal(2, statusFetchCalls);
        }
        finally
        {
            if (Directory.Exists(tempDir))
            {
                Directory.Delete(tempDir, recursive: true);
            }
        }
    }

    private static async Task<WebApplication> StartAppAsync(
        string tempDir,
        HttpMessageHandler upstreamHandler,
        Action<JsmOptions> configure,
        CancellationToken ct,
        bool seedOAuthToken = false)
    {
        Directory.CreateDirectory(tempDir);
        var dataKey = RandomNumberGenerator.GetBytes(ServiceSecretsOptions.ExpectedDataKeyBytes);
        var tokenPath = Path.Combine(tempDir, "token.json");
        var redirectPath = Path.Combine(tempDir, "redirect.json");

        var builder = WebApplication.CreateBuilder();
        builder.WebHost.UseTestServer();
        builder.Configuration.AddInMemoryCollection(new Dictionary<string, string?>
        {
            [ServiceSecretsOptions.ServiceTokenEnvironmentVariable] = InboundToken,
            [ServiceSecretsOptions.DataKeyEnvironmentVariable] = Convert.ToBase64String(dataKey)
        });
        builder.AddInteraApi("Intera.JiraServiceManagement.Api.Test", requiresDataVolume: true);

        var mvc = builder.Services.AddControllers();
        mvc.PartManager.ApplicationParts.Clear();
        mvc.AddApplicationPart(typeof(SourceController).Assembly);

        builder.Services
            .AddOptions<JsmOptions>()
            .Configure(o =>
            {
                o.OAuthTokenFilePath = tokenPath;
                o.RedirectUriFilePath = redirectPath;
                configure(o);
            })
            .ValidateOnStart();
        builder.Services.AddSingleton<IValidateOptions<JsmOptions>, JsmOptionsValidator>();

        builder.Services.AddHttpClient(JsmOptions.ClientName)
            .ConfigurePrimaryHttpMessageHandler(() => upstreamHandler);

        builder.Services.AddInteraFileOAuthStores(
            sp => sp.GetRequiredService<IOptionsMonitor<JsmOptions>>().CurrentValue.OAuthTokenFilePath,
            sp => sp.GetRequiredService<IOptionsMonitor<JsmOptions>>().CurrentValue.RedirectUriFilePath);

        builder.Services.AddSingleton<AtlassianTokenService<JsmOptions>>();
        builder.Services.AddSingleton<CoalescingResponseCache>();
        builder.Services.AddSingleton<JsmClient>();
        builder.Services.AddScoped<IJsmDataService, JsmDataService>();

        var app = builder.Build();
        app.UseInteraApi(httpsRedirection: false);
        await app.StartAsync(ct).ConfigureAwait(false);

        if (seedOAuthToken)
        {
            var store = app.Services.GetRequiredService<IOAuthTokenStore>();
            var providerName = app.Services.GetRequiredService<IOptions<JsmOptions>>().Value.ProviderName;
            await store.SaveAsync(
                new OAuthToken(providerName, "oauth-acc-token", "oauth-ref-token", "Bearer", "read:servicedesk-request read:jira-work", DateTimeOffset.UtcNow.AddHours(1), DateTimeOffset.UtcNow),
                ct).ConfigureAwait(false);
        }

        return app;
    }

    private static async Task<JsonDocument> PostQueryAsync(
        HttpClient client,
        string source,
        object body,
        CancellationToken ct,
        bool replaceOperatorKey = false,
        IReadOnlyDictionary<string, string>? headers = null)
    {
        var json = JsonSerializer.Serialize(body);
        if (replaceOperatorKey)
        {
            json = json.Replace("\"operator_\":", "\"operator\":", StringComparison.Ordinal);
        }

        using var req = new HttpRequestMessage(HttpMethod.Post, $"/api/Source/{source}/query")
        {
            Content = new StringContent(json, System.Text.Encoding.UTF8, "application/json")
        };
        req.Headers.Authorization = new AuthenticationHeaderValue("Bearer", InboundToken);
        if (headers is not null)
        {
            foreach (var (key, value) in headers)
            {
                req.Headers.TryAddWithoutValidation(key, value);
            }
        }

        using var res = await client.SendAsync(req, ct).ConfigureAwait(false);
        var resText = await res.Content.ReadAsStringAsync(ct).ConfigureAwait(false);
        Assert.True(res.StatusCode == HttpStatusCode.OK, $"Expected 200 OK for {source}, got {(int)res.StatusCode}: {resText}");
        return JsonDocument.Parse(resText);
    }
}
