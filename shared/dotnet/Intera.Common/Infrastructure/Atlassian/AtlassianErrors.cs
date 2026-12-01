namespace Intera.Common.Infrastructure.Atlassian;

/// <summary>
/// The deployment holds no usable Atlassian credentials, or a required scope / Jira permission is missing (401).
/// </summary>
public class AtlassianAuthorizationException(string message) : Exception(message);

/// <summary>
/// The request cannot be answered as asked: invalid JQL, unknown site, or result size past configured bounds (400).
/// </summary>
public class AtlassianRequestException(string message) : Exception(message);

/// <summary>
/// Atlassian's rate limit past configured retry headroom (429).
/// </summary>
public class AtlassianRateLimitException(string message, TimeSpan? retryAfter) : Exception(message)
{
    public TimeSpan? RetryAfter { get; } = retryAfter;
}

/// <summary>Atlassian failed on its side (5xx or unreadable payload) — surfaces as 502.</summary>
public class AtlassianUpstreamException(string message) : Exception(message);
