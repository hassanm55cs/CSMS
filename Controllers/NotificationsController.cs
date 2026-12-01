using System.Security.Claims;
using CSMS.Dto.NotificationDto;
using CSMS.service.Notification_serv;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;

namespace CSMS.Controllers;

[ApiController]
[Route("notifications")]
[Authorize]
public class NotificationsController : ControllerBase
{
    private readonly NotificationService _notificationService;
    private readonly EmergencyNotificationService _emergencyNotificationService;

    public NotificationsController(
        NotificationService notificationService,
        EmergencyNotificationService emergencyNotificationService)
    {
        _notificationService = notificationService;
        _emergencyNotificationService = emergencyNotificationService;
    }

    [HttpGet]
    public async Task<IActionResult> GetNotifications(
        [FromQuery] NotificationListQueryDto query)
    {
        var userId = User.FindFirstValue(ClaimTypes.NameIdentifier);
        if (userId is null)
        {
            return Unauthorized();
        }

        return Ok(await _notificationService.GetNotificationsAsync(userId, query));
    }

    [HttpPut("{notificationId:int}/read")]
    public async Task<IActionResult> MarkAsRead(int notificationId)
    {
        var userId = User.FindFirstValue(ClaimTypes.NameIdentifier);
        if (userId is null)
        {
            return Unauthorized();
        }

        var marked = await _notificationService.MarkAsReadAsync(userId, notificationId);
        return marked ? NoContent() : NotFound();
    }

    [HttpPut("read-all")]
    public async Task<IActionResult> MarkAllAsRead()
    {
        var userId = User.FindFirstValue(ClaimTypes.NameIdentifier);
        if (userId is null)
        {
            return Unauthorized();
        }

        var updatedCount = await _notificationService.MarkAllAsReadAsync(userId);
        return Ok(new { UpdatedCount = updatedCount });
    }

    [HttpGet("emergency")]
    [Authorize(Roles = "customer")]
    public async Task<IActionResult> GetEmergencyNotifications([FromQuery] NotificationListQueryDto query)
    {
        var userId = User.FindFirstValue(ClaimTypes.NameIdentifier);
        if (userId is null) return Unauthorized();
        return Ok(await _emergencyNotificationService.GetNotificationsAsync(userId, query));
    }

    [HttpPut("emergency/{notificationId:int}/read")]
    [Authorize(Roles = "customer")]
    public async Task<IActionResult> MarkEmergencyAsRead(int notificationId)
    {
        var userId = User.FindFirstValue(ClaimTypes.NameIdentifier);
        if (userId is null) return Unauthorized();
        return await _emergencyNotificationService.MarkAsReadAsync(userId, notificationId)
            ? NoContent()
            : NotFound();
    }

    [HttpPut("emergency/read-all")]
    [Authorize(Roles = "customer")]
    public async Task<IActionResult> MarkAllEmergencyAsRead()
    {
        var userId = User.FindFirstValue(ClaimTypes.NameIdentifier);
        if (userId is null) return Unauthorized();
        var updatedCount = await _emergencyNotificationService.MarkAllAsReadAsync(userId);
        return Ok(new { UpdatedCount = updatedCount });
    }
}
