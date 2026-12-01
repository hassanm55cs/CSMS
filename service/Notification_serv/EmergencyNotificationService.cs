using CSMS.Data;
using CSMS.Dto.NotificationDto;
using CSMS.ViewModel;
using Microsoft.EntityFrameworkCore;

namespace CSMS.service.Notification_serv;

public class EmergencyNotificationService
{
    private readonly ApplicationDbContext _context;

    public EmergencyNotificationService(ApplicationDbContext context)
    {
        _context = context;
    }

    public async Task<PagedViewModel<EmergencyNotificationViewModel>> GetNotificationsAsync(
        string customerUserId,
        NotificationListQueryDto query)
    {
        var notifications = _context.EmergencyNotifications
            .AsNoTracking()
            .Where(notification => notification.Customer.UserId == customerUserId);

        if (query.UnreadOnly)
        {
            notifications = notifications.Where(notification => !notification.IsRead);
        }

        var totalCount = await notifications.CountAsync();
        var data = await notifications
            .OrderByDescending(notification => notification.CreatedAt)
            .ThenByDescending(notification => notification.EmergencyNotificationId)
            .Skip((query.Page - 1) * query.PageSize)
            .Take(query.PageSize)
            .Select(notification => new EmergencyNotificationViewModel
            {
                EmergencyNotificationId = notification.EmergencyNotificationId,
                EmergencyRequestId = notification.EmergencyRequestId,
                Status = notification.Status,
                Message = notification.Message,
                IsRead = notification.IsRead,
                CreatedAt = notification.CreatedAt
            })
            .ToListAsync();

        return new PagedViewModel<EmergencyNotificationViewModel>
        {
            Data = data,
            Page = query.Page,
            PageSize = query.PageSize,
            TotalCount = totalCount
        };
    }

    public async Task<bool> MarkAsReadAsync(string customerUserId, int emergencyNotificationId)
    {
        var updated = await _context.EmergencyNotifications
            .Where(notification =>
                notification.EmergencyNotificationId == emergencyNotificationId &&
                notification.Customer.UserId == customerUserId &&
                !notification.IsRead)
            .ExecuteUpdateAsync(update => update.SetProperty(notification => notification.IsRead, true));

        if (updated > 0)
        {
            return true;
        }

        return await _context.EmergencyNotifications.AnyAsync(notification =>
            notification.EmergencyNotificationId == emergencyNotificationId &&
            notification.Customer.UserId == customerUserId);
    }

    public Task<int> MarkAllAsReadAsync(string customerUserId)
    {
        return _context.EmergencyNotifications
            .Where(notification => notification.Customer.UserId == customerUserId && !notification.IsRead)
            .ExecuteUpdateAsync(update => update.SetProperty(notification => notification.IsRead, true));
    }
}
