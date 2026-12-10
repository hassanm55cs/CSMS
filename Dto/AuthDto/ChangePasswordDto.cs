using System.ComponentModel.DataAnnotations;

namespace CSMS.Dto.AuthDto
{
    public class ChangePasswordDto
    {

        [Required]
        public string CurrentPassword { get; set; }
        [Required, MinLength(8, ErrorMessage = "New password must be at least 8 characters."), RegularExpression(@"^(?=.*[@#!])[\p{L}\p{Nd}@#!]{8,}$", ErrorMessage = "Use at least 8 characters. Include at least one of @, #, or !. Only letters, numbers, and these symbols are allowed.")]
        public string NewPassword { get; set; }
        [Required]
        [Compare(nameof(NewPassword),ErrorMessage = "New password and confirmation password do not match.") ]
        public string ConfirmPassword { get; set; }
    }
}
