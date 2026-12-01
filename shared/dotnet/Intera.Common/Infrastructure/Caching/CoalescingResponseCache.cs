using System.Collections.Concurrent;

namespace Intera.Common.Infrastructure.Caching;

/// <summary>
/// Reuses upstream answers for a short TTL and coalesces concurrent requests for the same key into a single call.
/// </summary>
public sealed class CoalescingResponseCache
{
    private static readonly TimeSpan PurgeInterval = TimeSpan.FromMinutes(2);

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

    public void Clear() => entries.Clear();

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
