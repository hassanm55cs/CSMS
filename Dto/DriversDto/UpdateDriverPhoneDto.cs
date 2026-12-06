using System.ComponentModel.DataAnnotations;

namespace CSMS.Dto.DriversDto;

public class UpdateDriverPhoneDto
{
    [Required, EmailAddress, MaxLength(80)]
    public string Email { get; set; } = null!;

    [Required, StringLength(11, MinimumLength = 11), RegularExpression(@"^[0-9]{11}$", ErrorMessage = "Phone number must contain exactly 11 digits.")]
    public string PhoneNumber { get; set; } = null!;
}
