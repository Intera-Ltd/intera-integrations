using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Options;

namespace Intera.Common.Infrastructure.Atlassian;

/// <summary>
/// Periodically refreshes an idle Atlassian OAuth 2.0 rotating refresh token before its 90-day inactivity expiry.
/// </summary>
public sealed class AtlassianTokenKeepAliveService<TOptions>(
    AtlassianTokenService<TOptions> tokens,
    IOptionsMonitor<TOptions> options,
    ILogger<AtlassianTokenKeepAliveService<TOptions>> logger) : BackgroundService
    where TOptions : class, IAtlassianOAuthOptions
{
    private static readonly TimeSpan CheckInterval = TimeSpan.FromHours(6);

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        using var timer = new PeriodicTimer(CheckInterval);

        do
        {
            try
            {
                await RefreshIfStaleAsync(stoppingToken).ConfigureAwait(false);
            }
            catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested)
            {
                return;
            }
            catch (Exception exception)
            {
                logger.LogWarning(exception, "Keeping the {Provider} grant alive failed; the next query will report why.", options.CurrentValue.ProviderName);
            }
        }
        while (await timer.WaitForNextTickAsync(stoppingToken).ConfigureAwait(false));
    }

    private async Task RefreshIfStaleAsync(CancellationToken cancellationToken)
    {
        var current = options.CurrentValue;
        var days = current.RefreshTokenKeepAliveDays;
        if (days <= 0 || string.IsNullOrWhiteSpace(current.ClientId) || string.IsNullOrWhiteSpace(current.ClientSecret))
        {
            return;
        }

        var lastRefresh = await tokens.GetLastRefreshAsync(cancellationToken).ConfigureAwait(false);
        if (lastRefresh is null || lastRefresh > DateTimeOffset.UtcNow.AddDays(-days))
        {
            return;
        }

        logger.LogInformation("The {Provider} grant was last refreshed {LastRefresh:u}; refreshing to keep it alive.", current.ProviderName, lastRefresh);
        await tokens.RefreshAsync(cancellationToken).ConfigureAwait(false);
    }
}
