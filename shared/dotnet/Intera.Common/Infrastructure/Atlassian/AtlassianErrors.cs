using System.Net;

namespace Intera.Common.Infrastructure.Atlassian;

/// <summary>
/// This deployment holds no usable Atlassian credentials: nobody has authorised it yet, the refresh token expired or
/// was revoked, the site was removed from the grant, or a required scope / Jira permission is missing. Surfaces as
/// <b>401</b> rather than 502 — Atlassian answered, and the thing to fix is this deployment's connection.
/// </summary>
public class AtlassianAuthorizationException(string message) : Exception(message);

/// <summary>
/// The request cannot be answered as asked: Atlassian refused it (invalid JQL, an unknown id), the site is ambiguous,
/// or the query would read more than this deployment allows. Surfaces as <b>400</b>; rows are never truncated instead.
/// </summary>
public class AtlassianRequestException(string message, HttpStatusCode? statusCode = null) : Exception(message)
{
    public HttpStatusCode? StatusCode { get; } = statusCode;
}

/// <summary>
/// Atlassian's rate limit, past what is worth waiting out inside one request — surfaces as <b>429</b>.
/// </summary>
public class AtlassianRateLimitException(string message, TimeSpan? retryAfter) : Exception(message)
{
    public TimeSpan? RetryAfter { get; } = retryAfter;
}

/// <summary>Atlassian failed on its side (5xx, an unreadable answer) — surfaces as <b>502</b>.</summary>
public class AtlassianUpstreamException(string message) : Exception(message);
