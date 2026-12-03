namespace CSMS.Dto.NotificationDto;

public sealed record VisitStatusChangedNotification(
    int VisitId,
    string Status,
    int? NotificationId = null,
    string? Message = null,
    DateTime? CreatedAt = null);
