using System.ComponentModel.DataAnnotations;

namespace CSMS.Dto.EmployeeDto;

public class UpdateEmployeeAdminDto
{
    [Required, MaxLength(30)]
    public string FullName { get; set; } = string.Empty;

    [Required, EmailAddress, MaxLength(80)]
    public string Email { get; set; } = string.Empty;

    [Required, MaxLength(20)]
    public string PhoneNumber { get; set; } = string.Empty;

    [Required, MaxLength(70)]
    public string Facultly { get; set; } = string.Empty;

    [Range(0, int.MaxValue)]
    public int YearsOfExperince { get; set; }

    public DateOnly StartingWorkDate { get; set; }

    [Range(typeof(decimal), "0", "999999999")]
    public decimal Salary { get; set; }

    [Range(1, int.MaxValue)]
    public int BranchId { get; set; }
}
