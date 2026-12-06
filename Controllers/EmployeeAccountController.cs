using System.Security.Claims;
using CSMS.Dto.AuthDto;
using CSMS.service.ChangePassword;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;

namespace CSMS.Controllers;

[ApiController]
[Route("Employee")]
[Authorize(Roles = "employee")]
public sealed class EmployeeAccountController : ControllerBase
{
    private readonly IChangePassword _changePassword;

    public EmployeeAccountController(IChangePassword changePassword)
    {
        _changePassword = changePassword;
    }

    [HttpPut("change-password")]
    public async Task<IActionResult> UpdatePassword([FromBody] ChangePasswordDto dto)
    {
        if (!ModelState.IsValid)
        {
            return ValidationProblem(ModelState);
        }

        var userId = User.FindFirstValue(ClaimTypes.NameIdentifier);
        if (string.IsNullOrWhiteSpace(userId))
        {
            return Unauthorized();
        }

        var result = await _changePassword.ChangePasswordAsync(userId, dto);
        return result.Success
            ? Ok(new { Message = "Password changed successfully." })
            : BadRequest(new { Errors = result.Errors });
    }
}
