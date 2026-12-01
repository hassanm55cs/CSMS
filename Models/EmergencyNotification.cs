namespace CSMS.Models;

public class EmergencyNotification
{
    public int EmergencyNotificationId { get; set; }

    public int CustomerId { get; set; }
    public Customer Customer { get; set; } = null!;

    public int EmergencyRequestId { get; set; }
    public EmergencyRequest EmergencyRequest { get; set; } = null!;

    public string Status { get; set; } = null!;
    public string Message { get; set; } = null!;
    public bool IsRead { get; set; }
    public DateTime CreatedAt { get; set; }
}
