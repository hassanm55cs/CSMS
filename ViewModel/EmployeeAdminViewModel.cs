namespace CSMS.ViewModel;

public class EmployeeAdminViewModel
{
    public int EmployeeId { get; set; }
    public string FullName { get; set; } = string.Empty;
    public string Email { get; set; } = string.Empty;
    public string PhoneNumber { get; set; } = string.Empty;
    public string Faculty { get; set; } = string.Empty;
    public int YearsOfExperience { get; set; }
    public DateOnly StartingWorkDate { get; set; }
    public decimal Salary { get; set; }
    public int BranchId { get; set; }
    public string BranchName { get; set; } = string.Empty;
}
