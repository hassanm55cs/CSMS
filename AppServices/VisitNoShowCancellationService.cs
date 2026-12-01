using CSMS.Data;
using CSMS.Enums;
using Microsoft.EntityFrameworkCore;

namespace CSMS.AppServices;

public sealed class VisitNoShowCancellationService(
    IServiceScopeFactory scopeFactory,
    ILogger<VisitNoShowCancellationService> logger) : BackgroundService
{
    private static readonly TimeSpan CheckInterval = TimeSpan.FromMinutes(15);
    private const string NoShowReason = "Customer did not arrive on the booked service date.";

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        while (!stoppingToken.IsCancellationRequested)
        {
            try
            {
                await using var scope = scopeFactory.CreateAsyncScope();
                var db = scope.ServiceProvider.GetRequiredService<ApplicationDbContext>();
                var today = CairoToday();

                var cancelled = await db.Visits
                    .Where(v => v.Status == Status.Entered && v.ServiceDate < today)
                    .ExecuteUpdateAsync(update => update
                        .SetProperty(v => v.Status, Status.Cancelled)
                        .SetProperty(v => v.CancellationReason, NoShowReason), stoppingToken);

                if (cancelled > 0)
                    logger.LogInformation("Cancelled {Count} entered visits as customer no-shows.", cancelled);
            }
            catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested)
            {
                break;
            }
            catch (Exception exception)
            {
                logger.LogError(exception, "Failed to cancel expired entered visits.");
            }

            await Task.Delay(CheckInterval, stoppingToken);
        }
    }

    internal static DateOnly CairoToday()
    {
        var zoneId = OperatingSystem.IsWindows() ? "Egypt Standard Time" : "Africa/Cairo";
        var cairo = TimeZoneInfo.FindSystemTimeZoneById(zoneId);
        return DateOnly.FromDateTime(TimeZoneInfo.ConvertTimeFromUtc(DateTime.UtcNow, cairo));
    }
}
