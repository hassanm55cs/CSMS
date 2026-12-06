using CSMS.Enums;

namespace CSMS.Helper;

public static class EmergencyStatusHelper
{
    // Statuses that still occupy the assigned driver and truck.
    public static readonly StatusEmergency[] ActiveStatuses =
    {
        StatusEmergency.requested,
        StatusEmergency.confirmed,
        StatusEmergency.assigned,
        StatusEmergency.onTheWay,
        StatusEmergency.arrived,
        StatusEmergency.tobranch
    };

    // An emergency remains open after the tow is handed to the branch until
    // the customer's service visit is completed. At that point the driver and
    // truck have already been released, so arrivedToBranch is not in ActiveStatuses.
    public static readonly StatusEmergency[] OpenStatuses =
    {
        StatusEmergency.requested,
        StatusEmergency.confirmed,
        StatusEmergency.assigned,
        StatusEmergency.onTheWay,
        StatusEmergency.arrived,
        StatusEmergency.tobranch,
        StatusEmergency.arrivedToBranch
    };

    // The enum members are camelCase (project convention); the API contract uses PascalCase.
    public static string ToApiName(this StatusEmergency status)
    {
        var name = status.ToString();
        return char.ToUpperInvariant(name[0]) + name[1..];
    }

    public static bool IsActive(this StatusEmergency status)
    {
        return Array.IndexOf(OpenStatuses, status) >= 0;
    }

    public static bool IsDriverActive(this StatusEmergency status)
    {
        return Array.IndexOf(ActiveStatuses, status) >= 0;
    }

    // Next allowed step once a driver is assigned. Requested -> Assigned only happens via assignment/accept.
    public static StatusEmergency? NextStatus(this StatusEmergency current)
    {
        return current switch
        {
            StatusEmergency.assigned or StatusEmergency.confirmed => StatusEmergency.onTheWay,
            StatusEmergency.onTheWay => StatusEmergency.arrived,
            StatusEmergency.arrived => StatusEmergency.arrivedToBranch,
            _ => null
        };
    }
}
