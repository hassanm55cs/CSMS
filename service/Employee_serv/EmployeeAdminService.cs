using System.Data;
using CSMS.Data;
using CSMS.Dto.EmployeeDto;
using CSMS.Models;
using CSMS.ViewModel;
using Microsoft.AspNetCore.Identity;
using Microsoft.EntityFrameworkCore;

namespace CSMS.service.Employee_serv;

public class EmployeeAdminService : IEmployeeAdminService
{
    private readonly ApplicationDbContext _context;
    private readonly UserManager<ApplicationUser> _userManager;

    public EmployeeAdminService(ApplicationDbContext context, UserManager<ApplicationUser> userManager)
    {
        _context = context;
        _userManager = userManager;
    }

    public async Task<PagedViewModel<EmployeeAdminViewModel>> GetEmployeesAsync(int page, int pageSize)
    {
        var query = _context.Employees.AsNoTracking();
        var totalCount = await query.CountAsync();
        var employees = await query
            .OrderBy(employee => employee.FullName)
            .ThenBy(employee => employee.EmployeeId)
            .Skip((page - 1) * pageSize)
            .Take(pageSize)
            .Select(employee => new EmployeeAdminViewModel
            {
                EmployeeId = employee.EmployeeId,
                FullName = employee.FullName,
                Email = employee.Email,
                PhoneNumber = employee.PhoneNumber,
                Faculty = employee.Facultly,
                YearsOfExperience = employee.YearsOfExperince,
                StartingWorkDate = employee.StartingWorkDate,
                Salary = employee.Salary,
                BranchId = employee.BranchId,
                BranchName = employee.Branch.BranchName
            })
            .ToListAsync();

        return new PagedViewModel<EmployeeAdminViewModel>
        {
            Data = employees,
            Page = page,
            PageSize = pageSize,
            TotalCount = totalCount
        };
    }

    public async Task<EmployeeAdminUpdateResult> UpdateEmployeeAsync(int employeeId, UpdateEmployeeAdminDto dto)
    {
        await using var transaction = _context.Database.IsRelational()
            ? await _context.Database.BeginTransactionAsync(IsolationLevel.Serializable)
            : null;

        var employee = await _context.Employees
            .SingleOrDefaultAsync(item => item.EmployeeId == employeeId);
        if (employee is null)
            return new EmployeeAdminUpdateResult(EmployeeAdminUpdateStatus.NotFound);

        var branch = await _context.ServiceBranches
            .SingleOrDefaultAsync(item => item.BranchId == dto.BranchId);
        if (branch is null)
            return new EmployeeAdminUpdateResult(EmployeeAdminUpdateStatus.BranchNotFound);

        var fullName = dto.FullName.Trim();
        var email = dto.Email.Trim();
        var phone = dto.PhoneNumber.Trim();
        var faculty = dto.Facultly.Trim();

        if (await _context.Employees.AnyAsync(item => item.EmployeeId != employeeId && item.Email == email))
            return new EmployeeAdminUpdateResult(EmployeeAdminUpdateStatus.EmailAlreadyUsed);
        if (await _context.Employees.AnyAsync(item => item.EmployeeId != employeeId && item.PhoneNumber == phone))
            return new EmployeeAdminUpdateResult(EmployeeAdminUpdateStatus.PhoneAlreadyUsed);

        ApplicationUser? user = null;
        if (!string.IsNullOrWhiteSpace(employee.UserId))
        {
            user = await _userManager.FindByIdAsync(employee.UserId);
            if (user is not null)
            {
                var emailOwner = await _userManager.FindByEmailAsync(email);
                if (emailOwner is not null && emailOwner.Id != user.Id)
                    return new EmployeeAdminUpdateResult(EmployeeAdminUpdateStatus.EmailAlreadyUsed);

                var emailResult = await _userManager.SetEmailAsync(user, email);
                if (!emailResult.Succeeded)
                    return new EmployeeAdminUpdateResult(EmployeeAdminUpdateStatus.IdentityFailed, Errors: emailResult.Errors.Select(error => error.Description).ToArray());

                var userNameResult = await _userManager.SetUserNameAsync(user, email);
                if (!userNameResult.Succeeded)
                    return new EmployeeAdminUpdateResult(EmployeeAdminUpdateStatus.IdentityFailed, Errors: userNameResult.Errors.Select(error => error.Description).ToArray());

                var phoneResult = await _userManager.SetPhoneNumberAsync(user, phone);
                if (!phoneResult.Succeeded)
                    return new EmployeeAdminUpdateResult(EmployeeAdminUpdateStatus.IdentityFailed, Errors: phoneResult.Errors.Select(error => error.Description).ToArray());
            }
        }

        employee.FullName = fullName;
        employee.Email = email;
        employee.PhoneNumber = phone;
        employee.Facultly = faculty;
        employee.YearsOfExperince = dto.YearsOfExperince;
        employee.StartingWorkDate = dto.StartingWorkDate;
        employee.Salary = dto.Salary;
        employee.BranchId = dto.BranchId;

        try
        {
            await _context.SaveChangesAsync();
            if (transaction is not null)
                await transaction.CommitAsync();
        }
        catch (DbUpdateException)
        {
            return new EmployeeAdminUpdateResult(EmployeeAdminUpdateStatus.DuplicateValue);
        }

        return new EmployeeAdminUpdateResult(EmployeeAdminUpdateStatus.Updated, new EmployeeAdminViewModel
        {
            EmployeeId = employee.EmployeeId,
            FullName = employee.FullName,
            Email = employee.Email,
            PhoneNumber = employee.PhoneNumber,
            Faculty = employee.Facultly,
            YearsOfExperience = employee.YearsOfExperince,
            StartingWorkDate = employee.StartingWorkDate,
            Salary = employee.Salary,
            BranchId = employee.BranchId,
            BranchName = branch.BranchName
        });
    }
}
