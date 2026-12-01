using CSMS.Dto;
using CSMS.service.Adminserv;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Http.HttpResults;
using Microsoft.AspNetCore.Mvc;
using System.Security.Claims;

namespace CSMS.Controllers
{
    [Route("/Admin-Actions")]
    [ApiController]
    [Authorize(Roles = "admin")]
    public class AdminController : ControllerBase
    {
        private readonly IAdminService _iadminService;
        private string? Owner =>
         User.FindFirstValue(ClaimTypes.NameIdentifier);

        public AdminController(IAdminService adminService)
        {
            _iadminService = adminService;
        }
        [HttpGet("dashboard")]
        public async Task<IActionResult> GetDashboard([FromQuery] AdminDashboardQueryDto query)
        {
            if (HasInvalidRange(query))
            {
                return BadRequest(new { Message = "FromDate must not be after ToDate." });
            }

            return Ok(await _iadminService.GetDashboardAsync(query));
        }
        [HttpGet("reports/revenue")]
        public async Task<IActionResult> GetRevenueReport([FromQuery] RevenueReportQueryDto query)
        {
            if (HasInvalidRange(query))
            {
                return BadRequest(new { Message = "FromDate must not be after ToDate." });
            }

            return Ok(new { Data = await _iadminService.GetRevenueReportAsync(query) });
        }
        [HttpGet("reports/fleet-utilization")]
        public async Task<IActionResult> GetFleetUtilization()
        {
            return Ok(await _iadminService.GetFleetUtilizationAsync());
        }
        [HttpGet("reports/branches")]
        public async Task<IActionResult> GetBranchReport([FromQuery] AdminDateRangeQueryDto query)
        {
            if (HasInvalidRange(query))
            {
                return BadRequest(new { Message = "FromDate must not be after ToDate." });
            }

            return Ok(new { Data = await _iadminService.GetBranchReportAsync(query) });
        }
        [HttpGet("Get-Emergenct-Request-Details/{emergencyId:int}")]
        public async Task<IActionResult> GetRequestAsync([FromRoute]int emergencyId)
        {
            var request = await _iadminService.GetRequestsDetailsAsync(emergencyId);
            if(request == null)
            {
                return NotFound();
            }
            return Ok(request);

        }
        [HttpGet("emergency-requests")]
        public async Task<IActionResult> GetEmergencyRequests([FromQuery] EmergencyRequestListQueryDto query)
        {
            if (!ModelState.IsValid)
            {
                return ValidationProblem(ModelState);
            }

            if (query.FromDate.HasValue && query.ToDate.HasValue && query.FromDate > query.ToDate)
            {
                return BadRequest(new { Message = "FromDate must not be after ToDate." });
            }

            return Ok(await _iadminService.GetEmergencyRequestsAsync(query));
        }

        [HttpGet("rentals")]
        public async Task<IActionResult> GetRentals([FromQuery] RentalListQueryDto query)
        {
            if (!ModelState.IsValid)
            {
                return ValidationProblem(ModelState);
            }

            if (query.FromDate.HasValue && query.ToDate.HasValue && query.FromDate > query.ToDate)
            {
                return BadRequest(new { Message = "FromDate must not be after ToDate." });
            }

            return Ok(await _iadminService.GetRentalsAsync(query));
        }

        [HttpPost("rentals/{rentalId:int}/end")]
        public async Task<IActionResult> EndRental(int rentalId)
        {
            var result = await _iadminService.EndRentalAsync(rentalId);
            return result.Status switch
            {
                AdminRentalActionStatus.Success => Ok(result.Rental),
                AdminRentalActionStatus.NotFound => NotFound(new { Message = "Rental not found." }),
                AdminRentalActionStatus.NotActive => Conflict(new { Message = "Only an active rental can be ended. Upcoming rentals can be cancelled." }),
                AdminRentalActionStatus.AlreadyCompleted => Conflict(new { Message = "This rental has already ended." }),
                AdminRentalActionStatus.AlreadyCancelled => Conflict(new { Message = "This rental has already been cancelled." }),
                _ => StatusCode(StatusCodes.Status500InternalServerError)
            };
        }

        [HttpPost("rentals/{rentalId:int}/cancel")]
        public async Task<IActionResult> CancelRental(int rentalId, [FromBody] CancelDto? dto = null)
        {
            var result = await _iadminService.CancelRentalAsync(rentalId, dto?.Reason);
            return result.Status switch
            {
                AdminRentalActionStatus.Success => Ok(result.Rental),
                AdminRentalActionStatus.NotFound => NotFound(new { Message = "Rental not found." }),
                AdminRentalActionStatus.NotCancellable => Conflict(new { Message = "Only upcoming rentals can be cancelled. End an active rental when the car is returned." }),
                AdminRentalActionStatus.AlreadyCompleted => Conflict(new { Message = "A completed rental cannot be cancelled." }),
                AdminRentalActionStatus.AlreadyCancelled => Conflict(new { Message = "This rental has already been cancelled." }),
                _ => StatusCode(StatusCodes.Status500InternalServerError)
            };
        }

        private static bool HasInvalidRange(AdminDateRangeQueryDto query)
        {
            return query.FromDate.HasValue && query.ToDate.HasValue && query.FromDate > query.ToDate;
        }

    }
}
