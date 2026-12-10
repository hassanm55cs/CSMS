using System.ComponentModel.DataAnnotations;

namespace CSMS.Dto.AuthDto
{
    public class RegisterDto
    {
        [Required]
        [StringLength(30)]
        public string FullName { get; set; } = string.Empty;

        [Required]
        [EmailAddress]
        [StringLength(80)]
        public string Email { get; set; } = string.Empty;

        [Required]
        [Phone]
        public string PhoneNumber { get; set; } = string.Empty;

        [Required]
        [StringLength(50)]
        public string Address { get; set; } = string.Empty;

        [Required]
        [MinLength(8, ErrorMessage = "Password must be at least 8 characters.")]
        [RegularExpression(@"^(?=.*[@#!])[\p{L}\p{Nd}@#!]{8,}$", ErrorMessage = "Use at least 8 characters. Include at least one of @, #, or !. Only letters, numbers, and these symbols are allowed.")]
        public string Password { get; set; } = string.Empty;

        [Required]
        [Compare(nameof(Password))]
        public string ConfirmPassword { get; set; } = string.Empty;
    }
}


