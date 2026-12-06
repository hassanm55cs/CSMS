using CSMS.Dto.EmployeeDto;
using CSMS.service.Employee_serv;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;

namespace CSMS.Controllers;

[ApiController]
[Route("Employees")]
[Authorize(Roles = "admin")]
public class EmployeesController : ControllerBase
{
    private readonly IEmployeeAdminService _employeeService;

    public EmployeesController(IEmployeeAdminService employeeService)
    {
        _employeeService = employeeService;
    }

    [HttpGet]
    public async Task<IActionResult> GetEmployees([FromQuery] int page = 1, [FromQuery] int pageSize = 100)
    {
        page = Math.Max(1, page);
        pageSize = Math.Clamp(pageSize, 1, 500);
        return Ok(await _employeeService.GetEmployeesAsync(page, pageSize));
    }

    [HttpPut("{employeeId:int}")]
    public async Task<IActionResult> UpdateEmployee(int employeeId, [FromBody] UpdateEmployeeAdminDto dto)
    {
        if (!ModelState.IsValid)
            return BadRequest(ModelState);

        var result = await _employeeService.UpdateEmployeeAsync(employeeId, dto);
        return result.Status switch
        {
            EmployeeAdminUpdateStatus.Updated => Ok(result.Employee),
            EmployeeAdminUpdateStatus.NotFound => NotFound(new { Message = "Employee not found." }),
            EmployeeAdminUpdateStatus.BranchNotFound => BadRequest(new { Message = "The selected branch does not exist." }),
            EmployeeAdminUpdateStatus.EmailAlreadyUsed => Conflict(new { Message = "Email is already in use." }),
            EmployeeAdminUpdateStatus.PhoneAlreadyUsed => Conflict(new { Message = "Phone number is already in use." }),
            EmployeeAdminUpdateStatus.DuplicateValue => Conflict(new { Message = "Email or phone number is already in use." }),
            EmployeeAdminUpdateStatus.IdentityFailed => BadRequest(new { Errors = result.Errors }),
            _ => StatusCode(StatusCodes.Status500InternalServerError)
        };
    }
}
