namespace CSMS.ViewModel;

public class EmergencyNotificationViewModel
{
    public int EmergencyNotificationId { get; set; }
    public int EmergencyRequestId { get; set; }
    public string Status { get; set; } = null!;
    public string Message { get; set; } = null!;
    public bool IsRead { get; set; }
    public DateTime CreatedAt { get; set; }
}
