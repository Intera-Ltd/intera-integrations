using System.Collections.Concurrent;

namespace Intera.Common.Infrastructure.Caching;

/// <summary>
/// Reuses upstream answers for a short while, and lets concurrent requests for the same read share one call.
/// </summary>
/// <remarks>
/// <para>
/// Upstream APIs meter every call against a rate or points quota per site/account, and one dashboard asks for the same
/// source several times at once — the rows, a page, its total — while derived sources share one underlying search.
/// Callers include the credential/grant version, the site, and the full request in <c>key</c> so nothing crosses
/// grants, sites, or filters.
/// </para>
/// <para>
/// The shared call is not cancelled by the first caller's token: others may be waiting on it. Each caller stops
/// waiting on its own cancellation, and the call itself is bounded by the HTTP timeout. A failed call is dropped at
/// once, so a refusal is not served from cache.
/// </para>
/// </remarks>
public sealed class CoalescingResponseCache
{
    private static readonly TimeSpan PurgeInterval = TimeSpan.FromMinutes(1);

    private readonly ConcurrentDictionary<string, Entry> entries = new(StringComparer.Ordinal);
    private long lastPurgeTicks = DateTimeOffset.UtcNow.UtcTicks;

    public async Task<T> GetOrAddAsync<T>(
        string key,
        TimeSpan lifetime,
        Func<CancellationToken, Task<T>> load,
        CancellationToken cancellationToken)
        where T : class
    {
        ArgumentNullException.ThrowIfNull(load);

        if (lifetime <= TimeSpan.Zero)
        {
            return await load(cancellationToken).ConfigureAwait(false);
        }

        PurgeExpired();

        var now = DateTimeOffset.UtcNow;

        // Lazy: AddOrUpdate may run its factories more than once under contention, and only the entry that won may
        // start an upstream HTTP call.
        var candidate = new Entry(new Lazy<Task<object>>(() => StartLoad(load)), now + lifetime);
        var entry = entries.AddOrUpdate(
            key,
            candidate,
            (_, existing) => existing.ExpiresAt > now && !existing.Value.Value.IsFaulted && !existing.Value.Value.IsCanceled
                ? existing
                : candidate);

        var task = entry.Value.Value;
        try
        {
            return (T)await task.WaitAsync(cancellationToken).ConfigureAwait(false);
        }
        catch when (task.IsFaulted || task.IsCanceled)
        {
            entries.TryRemove(new KeyValuePair<string, Entry>(key, entry));
            throw;
        }
    }

    /// <summary>Drops everything — e.g. after a new grant, whose sites or permissions may differ.</summary>
    public void Clear() => entries.Clear();

    // Intentionally passes CancellationToken.None: the first caller cancelling its own wait must not abort the shared
    // in-flight load that other concurrent callers are awaiting; the underlying HttpClient timeout bounds the call.
    private static Task<object> StartLoad<T>(Func<CancellationToken, Task<T>> load)
        where T : class =>
        Task.Run(async () => (object)await load(CancellationToken.None).ConfigureAwait(false));

    private void PurgeExpired()
    {
        var now = DateTimeOffset.UtcNow;
        var last = Interlocked.Read(ref lastPurgeTicks);
        if (now.UtcTicks - last < PurgeInterval.Ticks
            || Interlocked.CompareExchange(ref lastPurgeTicks, now.UtcTicks, last) != last)
        {
            return;
        }

        foreach (var pair in entries)
        {
            if (pair.Value.ExpiresAt <= now)
            {
                entries.TryRemove(pair);
            }
        }
    }

    private sealed record Entry(Lazy<Task<object>> Value, DateTimeOffset ExpiresAt);
}
