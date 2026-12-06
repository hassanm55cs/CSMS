using CSMS.Dto.EmployeeDto;
using CSMS.ViewModel;

namespace CSMS.service.Employee_serv;

public interface IEmployeeAdminService
{
    Task<PagedViewModel<EmployeeAdminViewModel>> GetEmployeesAsync(int page, int pageSize);
    Task<EmployeeAdminUpdateResult> UpdateEmployeeAsync(int employeeId, UpdateEmployeeAdminDto dto);
}

public enum EmployeeAdminUpdateStatus
{
    Updated,
    NotFound,
    BranchNotFound,
    EmailAlreadyUsed,
    PhoneAlreadyUsed,
    IdentityFailed,
    DuplicateValue
}

public record EmployeeAdminUpdateResult(EmployeeAdminUpdateStatus Status,EmployeeAdminViewModel? Employee = null,string[]? Errors = null);
