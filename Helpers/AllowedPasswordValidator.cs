using CSMS.Models;
using Microsoft.AspNetCore.Identity;

namespace CSMS.Helpers;

/// <summary>
/// Passwords are validated before Identity hashes them; the database only stores the hash.
/// </summary>
public sealed class AllowedPasswordValidator : IPasswordValidator<ApplicationUser>
{
    public Task<IdentityResult> ValidateAsync(
        UserManager<ApplicationUser> manager,
        ApplicationUser user,
        string? password)
    {
        const string message = "Use at least 8 characters. Include at least one of @, #, or !. Only letters, numbers, and these symbols are allowed.";

        if (string.IsNullOrEmpty(password) || password.Length < 8 ||
            !password.Any(character => character is '@' or '#' or '!') ||
            password.Any(character => !char.IsLetterOrDigit(character) && character is not ('@' or '#' or '!')))
        {
            return Task.FromResult(IdentityResult.Failed(new IdentityError
            {
                Code = "InvalidPasswordFormat",
                Description = message
            }));
        }

        return Task.FromResult(IdentityResult.Success);
    }
}
