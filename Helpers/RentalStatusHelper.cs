using CSMS.Enums;

namespace CSMS.Helper;

public static class RentalStatusHelper
{
    public static DateOnly Today() => DateOnly.FromDateTime(DateTime.UtcNow);

    // Upcoming and normal completion are derived from dates; early completion is stored.
    public static RentalStatus Resolve(
        bool isCancelled,
        DateOnly start,
        DateOnly end,
        DateOnly today,
        bool isCompleted = false)
    {
        if (isCancelled)
        {
            return RentalStatus.Cancelled;
        }

        if (isCompleted)
        {
            return RentalStatus.Completed;
        }

        if (today < start)
        {
            return RentalStatus.Upcoming;
        }

        return today > end ? RentalStatus.Completed : RentalStatus.Active;
    }
}
