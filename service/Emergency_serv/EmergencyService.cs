using System.Data;
using CSMS.Data;
using CSMS.Dto;
using CSMS.Enums;
using CSMS.Helper;
using CSMS.Hubs;
using CSMS.Models;
using CSMS.ViewModel;
using Microsoft.AspNetCore.SignalR;
using Microsoft.EntityFrameworkCore;

namespace CSMS.service.Emergency_serv;

public class EmergencyService:IEmergencyService
{
    private const double ArrivalRadiusKm = 0.1;
    private static readonly TimeSpan MaxArrivalLocationAge = TimeSpan.FromSeconds(30);

    private readonly ApplicationDbContext _context;
    private readonly IHubContext<NotificationHub> _notificationHub;

    public EmergencyService(ApplicationDbContext context, IHubContext<NotificationHub> notificationHub)
    {
        _context = context;
        _notificationHub = notificationHub;
    }

    // ------------------------------------------------------------------
    // Customer
    // ------------------------------------------------------------------

    public async Task<EmergencyResult> CreateRequestAsync(string userId, CreateEmergencyRequestDto dto)
    {
        var latitude = dto.Latitude!.Value;
        var longitude = dto.Longitude!.Value;
        if (!GeoHelper.IsValid(latitude, longitude))
        {
            return new EmergencyResult(EmergencyResultStatus.InvalidCoordinates);
        }

        var problemType = SosProblemTypes.Find(dto.ProblemType);
        if (problemType is null)
        {
            return new EmergencyResult(EmergencyResultStatus.InvalidProblemType);
        }

        var customer = await _context.Customers
            .AsNoTracking()
            .SingleOrDefaultAsync(item => item.UserId == userId);
        if (customer is null)
        {
            return new EmergencyResult(EmergencyResultStatus.CustomerNotFound);
        }

        // The car must belong to the calling customer.
        var licencePlate = dto.CarLicencePlate.Trim();
        var carExists = await _context.Cars
            .AnyAsync(car => car.LicencesPlate == licencePlate && car.CustomerId == customer.CustomerId);
        if (!carExists)
        {
            return new EmergencyResult(EmergencyResultStatus.CarNotFound);
        }

        await using var transaction = _context.Database.IsRelational()
            ? await _context.Database.BeginTransactionAsync(IsolationLevel.Serializable)
            : null;

        EmergencyRequest emergencyRequest;
        int? nearestBranchId;
        try
        {
            var activeStatuses = EmergencyStatusHelper.OpenStatuses;
            var hasActiveRequest = await _context.EmergencyRequests.AnyAsync(request =>
                request.CarLicencePlate == licencePlate &&
                activeStatuses.Contains(request.StatusEmergency));
            if (hasActiveRequest)
            {
                return new EmergencyResult(EmergencyResultStatus.DuplicateActiveRequest);
            }

            nearestBranchId = await FindNearestBranchIdAsync(latitude, longitude);

            var now = DateTime.UtcNow;
            emergencyRequest = new EmergencyRequest
            {
                CarLicencePlate = licencePlate,
                BranchId = nearestBranchId,
                ProblemType = problemType,
                Description = string.IsNullOrWhiteSpace(dto.Description) ? null : dto.Description.Trim(),
                Latitude = GeoHelper.Format(latitude),
                Longitude = GeoHelper.Format(longitude),
                StatusEmergency = StatusEmergency.requested,
                EmergenctTime = now,
                UpdatedAt = now
            };

            _context.EmergencyRequests.Add(emergencyRequest);
            await _context.SaveChangesAsync();

            if (transaction is not null)
            {
                await transaction.CommitAsync();
            }
        }
        catch (Exception ex) when (ConcurrencyExceptionHelper.IsConcurrencyOrDeadlock(ex))
        {
            return new EmergencyResult(EmergencyResultStatus.DuplicateActiveRequest);
        }

        var result = await LoadResultAsync(emergencyRequest.EmergencyRequestId);
        if (result.Request is not null)
        {
            await BroadcastEmergencyAsync("EmergencyRequestCreated", result.Request, userId, nearestBranchId);
        }

        return result;
    }

    public async Task<PagedViewModel<EmergencyRequestViewModel>> GetMyRequestsAsync(
        string userId,
        EmergencyRequestListQueryDto query)
    {
        var requests = ApplyFilters(
            RequestsWithDetails()
                .AsNoTracking()
                .Where(request => request.CarLicencePlateNavigation.Customer.UserId == userId),
            query);

        var totalCount = await requests.CountAsync();
        var page = await requests
            .OrderByDescending(request => request.EmergenctTime)
            .ThenByDescending(request => request.EmergencyRequestId)
            .Skip((query.Page - 1) * query.PageSize)
            .Take(query.PageSize)
            .ToListAsync();

        return new PagedViewModel<EmergencyRequestViewModel>
        {
            Data = page.Select(ToViewModel).ToList(),
            Page = query.Page,
            PageSize = query.PageSize,
            TotalCount = totalCount
        };
    }

    // Owner, assigned driver or admin. Anyone else gets "not found" so ids cannot be probed.
    public async Task<EmergencyRequestViewModel?> GetRequestAsync(
        int emergencyRequestId,
        string userId,
        bool isAdmin)
    {
        var request = await RequestsWithDetails()
            .AsNoTracking()
            .Where(item =>
                item.EmergencyRequestId == emergencyRequestId &&
                (isAdmin ||
                 item.CarLicencePlateNavigation.Customer.UserId == userId ||
                 (item.Driver != null && item.Driver.UserId == userId)))
            .SingleOrDefaultAsync();

        return request is null ? null : ToViewModel(request);
    }

    // ------------------------------------------------------------------
    // Admin
    // ------------------------------------------------------------------

    public async Task<EmergencyResult> AssignAsync(int emergencyRequestId, AssignEmergencyDto dto)
    {
        var request = await _context.EmergencyRequests
            .Include(item => item.Driver)
            .Include(item => item.Truck)
            .SingleOrDefaultAsync(item => item.EmergencyRequestId == emergencyRequestId);
        if (request is null)
        {
            return new EmergencyResult(EmergencyResultStatus.NotFound);
        }

        // Re-assigning is allowed only until the driver is on the way.
        if (request.StatusEmergency is not (StatusEmergency.requested or
            StatusEmergency.confirmed or
            StatusEmergency.assigned))
        {
            return new EmergencyResult(EmergencyResultStatus.NotAssignable);
        }

        var driver = await _context.Drivers
            .SingleOrDefaultAsync(item => item.DriverId == dto.DriverId!.Value);
        if (driver is null)
        {
            return new EmergencyResult(EmergencyResultStatus.DriverNotFound);
        }

        var truckPlate = dto.TruckLicencePlate.Trim();
        var truck = await _context.EmergencyTrucks
            .SingleOrDefaultAsync(item => item.LicencePlate == truckPlate);
        if (truck is null)
        {
            return new EmergencyResult(EmergencyResultStatus.TruckNotFound);
        }

        var sameDriver = request.DriverId == driver.DriverId;
        var sameTruck = request.TruckLicencePlate == truck.LicencePlate;

        if (!sameDriver &&
            (driver.IsAvailable != true ||
             await HasActiveRequestAsync(driver.DriverId, emergencyRequestId)))
        {
            return new EmergencyResult(EmergencyResultStatus.DriverUnavailable);
        }

        if (!sameTruck && !truck.IsAvailable)
        {
            return new EmergencyResult(EmergencyResultStatus.TruckUnavailable);
        }

        if (driver.BranchId != truck.BranchId)
        {
            return new EmergencyResult(EmergencyResultStatus.BranchMismatch);
        }

        // Free the previous driver / truck when re-assigning.
        if (!sameDriver && request.Driver is not null)
        {
            request.Driver.IsAvailable = true;
        }

        if (!sameTruck && request.Truck is not null)
        {
            request.Truck.IsAvailable = true;
        }

        request.DriverId = driver.DriverId;
        request.BranchId ??= driver.BranchId;
        request.TruckLicencePlate = truck.LicencePlate;
        request.StatusEmergency = StatusEmergency.assigned;
        request.UpdatedAt = DateTime.UtcNow;
        driver.IsAvailable = false;
        // Do not expose coordinates saved from a previous shift as this job's live location.
        driver.Latitude = null;
        driver.Longitude = null;
        truck.IsAvailable = false;

        if (!await TrySaveAsync())
        {
            return new EmergencyResult(EmergencyResultStatus.Conflict);
        }

        var result = await LoadResultAsync(emergencyRequestId);
        if (result.Request is not null)
        {
            var customerUserId = await GetCustomerUserIdAsync(emergencyRequestId);
            await BroadcastEmergencyAsync("EmergencyRequestUpdated", result.Request, customerUserId, request.BranchId ?? driver.BranchId);
        }

        return result;
    }

    // ------------------------------------------------------------------
    // Status flow (assigned driver or admin)
    // ------------------------------------------------------------------

    public async Task<EmergencyResult> UpdateStatusAsync(
        int emergencyRequestId,
        string userId,
        bool isAdmin,
        UpdateEmergencyStatusDto dto)
    {
        if (!Enum.TryParse<StatusEmergency>(dto.Status, true, out var target) ||
            !Enum.IsDefined(target))
        {
            return new EmergencyResult(EmergencyResultStatus.InvalidStatus);
        }

        // Requested/Assigned come from assignment, Cancelled from the cancel endpoint.
        if (target is not (StatusEmergency.onTheWay or
            StatusEmergency.arrived or
            StatusEmergency.arrivedToBranch))
        {
            return new EmergencyResult(EmergencyResultStatus.InvalidTransition);
        }

        if (dto.Latitude.HasValue != dto.Longitude.HasValue ||
            (dto.Latitude.HasValue && !GeoHelper.IsValid(dto.Latitude.Value, dto.Longitude!.Value)))
        {
            return new EmergencyResult(EmergencyResultStatus.InvalidCoordinates);
        }

        var request = await _context.EmergencyRequests
            .Include(item => item.Driver)
            .Include(item => item.Truck)
            .Include(c=>c.CarLicencePlateNavigation)
            .ThenInclude(m => m.Visits)
            .SingleOrDefaultAsync(item => item.EmergencyRequestId == emergencyRequestId);
        if (request is null)
        {
            return new EmergencyResult(EmergencyResultStatus.NotFound);
        }

        if (!isAdmin && (request.Driver is null || request.Driver.UserId != userId))
        {
            return new EmergencyResult(EmergencyResultStatus.Forbidden);
        }

        if (request.Driver is null || request.StatusEmergency.NextStatus() != target)
        {
            return new EmergencyResult(EmergencyResultStatus.InvalidTransition);
        }

        if (!isAdmin && target == StatusEmergency.arrived)
        {
            var locationIsRecent = DateTime.UtcNow - request.UpdatedAt <= MaxArrivalLocationAge;
            var hasDriverLocation = GeoHelper.TryParse(request.Driver.Latitude, request.Driver.Longitude,
                out var driverLatitude, out var driverLongitude);
            if (!locationIsRecent || !hasDriverLocation)
            {
                return new EmergencyResult(EmergencyResultStatus.DriverLocationUnavailable);
            }

            if (!GeoHelper.TryParse(request.Latitude, request.Longitude,
                    out var customerLatitude, out var customerLongitude) ||
                GeoHelper.DistanceKm(driverLatitude, driverLongitude, customerLatitude, customerLongitude) > ArrivalRadiusKm)
            {
                return new EmergencyResult(EmergencyResultStatus.DriverNotAtCustomer);
            }
        }

        request.StatusEmergency = target;
        request.UpdatedAt = DateTime.UtcNow;

        if (dto.Latitude.HasValue)
        {
            request.Driver.Latitude = GeoHelper.Format(dto.Latitude.Value);
            request.Driver.Longitude = GeoHelper.Format(dto.Longitude!.Value);
        }

        if (target == StatusEmergency.arrivedToBranch)
        {
            // Completing an emergency hands the customer's car over to the branch
            // chosen for this request (fall back to the driver's branch if none was set).
            // Visits are visible to the customer through their car ownership.
            var destinationBranchId = request.BranchId ?? request.Driver.BranchId;
            var alreadyHasVisitToday = request.CarLicencePlateNavigation.Visits.Any(visit =>
                visit.Status == Status.Entered &&
                visit.ServiceDate == DateOnly.FromDateTime(DateTime.UtcNow));
            if (!alreadyHasVisitToday)
            {
                _context.Visits.Add(new Visit
                {
                    CarId = request.CarLicencePlate,
                    BranchId = destinationBranchId,
                    ServiceDate = DateOnly.FromDateTime(DateTime.UtcNow),
                    Status = Status.Entered
                });
            }

            // The tow is finished for the driver. The emergency itself remains
            // open as arrivedToBranch until VisitService completes the visit.
            ReleaseDriverAndTruck(request);
        }

        if (!await TrySaveAsync())
        {
            return new EmergencyResult(EmergencyResultStatus.Conflict);
        }

        var result = await LoadResultAsync(emergencyRequestId);
        if (result.Request is not null)
        {
            var customerUserId = await GetCustomerUserIdAsync(emergencyRequestId);
            await BroadcastEmergencyAsync("EmergencyRequestUpdated", result.Request, customerUserId, request.BranchId ?? request.Driver.BranchId);
        }

        return result;
    }

    public async Task<EmergencyResult> CancelAsync(
        int emergencyRequestId,
        string userId,
        bool isAdmin,
        string? reason)
    {
        var request = await _context.EmergencyRequests
            .Include(item => item.Driver)
            .Include(item => item.Truck)
            .Include(item => item.CarLicencePlateNavigation)
                .ThenInclude(car => car.Customer)
            .SingleOrDefaultAsync(item => item.EmergencyRequestId == emergencyRequestId);
        if (request is null)
        {
            return new EmergencyResult(EmergencyResultStatus.NotFound);
        }

        var isOwner = request.CarLicencePlateNavigation.Customer.UserId == userId;
        var isAssignedDriver = request.Driver is not null && request.Driver.UserId == userId;
        if (!isAdmin && !isOwner && !isAssignedDriver)
        {
            return new EmergencyResult(EmergencyResultStatus.NotFound);
        }

        if (!isAdmin && isOwner && !isAssignedDriver && request.StatusEmergency is (StatusEmergency.arrived or
            StatusEmergency.tobranch or StatusEmergency.arrivedToBranch))
        {
            return new EmergencyResult(EmergencyResultStatus.CannotCancelAfterArrival);
        }

        if (!request.StatusEmergency.IsActive())
        {
            return new EmergencyResult(EmergencyResultStatus.AlreadyClosed);
        }

        var driverWasActive = request.StatusEmergency.IsDriverActive();
        var now = DateTime.UtcNow;
        request.StatusEmergency = StatusEmergency.cancelled;
        request.CancelledAt = now;
        request.UpdatedAt = now;
        request.CancellationReason = string.IsNullOrWhiteSpace(reason) ? null : reason.Trim();
        if (driverWasActive)
        {
            ReleaseDriverAndTruck(request);
        }

        if (!await TrySaveAsync())
        {
            return new EmergencyResult(EmergencyResultStatus.Conflict);
        }

        var result = await LoadResultAsync(emergencyRequestId);
        if (result.Request is not null)
        {
            await BroadcastEmergencyAsync(
                "EmergencyRequestUpdated",
                result.Request,
                request.CarLicencePlateNavigation.Customer.UserId,
                request.BranchId ?? request.Driver?.BranchId);
        }

        return result;
    }

    // ------------------------------------------------------------------
    // Driver app (identity always comes from the token)
    // ------------------------------------------------------------------

    public async Task<PagedViewModel<DriverEmergencyRequestViewModel>> GetDriverRequestsAsync(
        string userId,
        EmergencyRequestListQueryDto query,
        bool? assigned,
        int? branchId)
    {
        var driverBranchId = await _context.Drivers
            .AsNoTracking()
            .Where(driver => driver.UserId == userId)
            .Select(driver => (int?)driver.BranchId)
            .SingleOrDefaultAsync();

        var requests = RequestsWithDetails().AsNoTracking();

        requests = assigned switch
        {
            true => requests.Where(request =>
                request.Driver != null && request.Driver.UserId == userId),
            false => requests.Where(request =>
                request.DriverId == null &&
                request.StatusEmergency == StatusEmergency.requested &&
                (request.BranchId == null || (driverBranchId.HasValue && request.BranchId == driverBranchId.Value))),
            _ => requests.Where(request =>
                (request.DriverId == null &&
                 request.StatusEmergency == StatusEmergency.requested &&
                 (request.BranchId == null || (driverBranchId.HasValue && request.BranchId == driverBranchId.Value))) ||
                (request.Driver != null && request.Driver.UserId == userId))
        };

        if (branchId.HasValue)
        {
            var branch = branchId.Value;
            requests = requests.Where(request =>
                request.BranchId == branch ||
                (request.Driver != null && request.Driver.BranchId == branch));
        }

        requests = ApplyFilters(requests, query);

        var totalCount = await requests.CountAsync();
        var page = await requests
            .OrderByDescending(request => request.EmergenctTime)
            .ThenByDescending(request => request.EmergencyRequestId)
            .Skip((query.Page - 1) * query.PageSize)
            .Take(query.PageSize)
            .ToListAsync();

        return new PagedViewModel<DriverEmergencyRequestViewModel>
        {
            Data = page.Select(request => ToDriverViewModel(request, userId)).ToList(),
            Page = query.Page,
            PageSize = query.PageSize,
            TotalCount = totalCount
        };
    }

    // A driver can open their nearest-branch open pool or their own requests, nothing else.
    public async Task<DriverEmergencyRequestViewModel?> GetDriverRequestAsync(
        int emergencyRequestId,
        string userId)
    {
        var driverBranchId = await _context.Drivers
            .AsNoTracking()
            .Where(driver => driver.UserId == userId)
            .Select(driver => (int?)driver.BranchId)
            .SingleOrDefaultAsync();

        var request = await RequestsWithDetails()
            .AsNoTracking()
            .Where(item =>
                item.EmergencyRequestId == emergencyRequestId &&
                ((item.DriverId == null &&
                  item.StatusEmergency == StatusEmergency.requested &&
                  (item.BranchId == null || (driverBranchId.HasValue && item.BranchId == driverBranchId.Value))) ||
                 (item.Driver != null && item.Driver.UserId == userId)))
            .SingleOrDefaultAsync();

        return request is null ? null : ToDriverViewModel(request, userId);
    }

    public async Task<List<EmergencyTruckSummaryViewModel>> GetAvailableBranchTrucksAsync(string userId)
    {
        var driver = await _context.Drivers
            .AsNoTracking()
            .SingleOrDefaultAsync(item => item.UserId == userId);
        if (driver is null)
        {
            return [];
        }

        var trucks = await _context.EmergencyTrucks
            .AsNoTracking()
            .Where(t => t.BranchId == driver.BranchId && t.IsAvailable)
            .OrderByDescending(t => t.DriverId == driver.DriverId)
            .ThenBy(t => t.LicencePlate)
            .ToListAsync();

        return trucks.Select(t => new EmergencyTruckSummaryViewModel
        {
            LicencePlate = t.LicencePlate,
            TruckCompany = t.TruckCompany,
            TruckModel = t.TruckModel
        }).ToList();
    }

    public async Task<EmergencyResult> AcceptAsync(
        int emergencyRequestId,
        string userId,
        string? truckLicencePlate)
    {
        await using var transaction = _context.Database.IsRelational()
            ? await _context.Database.BeginTransactionAsync(IsolationLevel.Serializable)
            : null;

        Driver? driver;
        EmergencyRequest? request;
        try
        {
            driver = await _context.Drivers
                .SingleOrDefaultAsync(item => item.UserId == userId);
            if (driver is null)
            {
                return new EmergencyResult(EmergencyResultStatus.DriverNotFound);
            }

            request = await _context.EmergencyRequests
                .SingleOrDefaultAsync(item => item.EmergencyRequestId == emergencyRequestId);
            if (request is null)
            {
                return new EmergencyResult(EmergencyResultStatus.NotFound);
            }

            if (request.StatusEmergency != StatusEmergency.requested || request.DriverId is not null)
            {
                return new EmergencyResult(EmergencyResultStatus.NotAssignable);
            }

            if (request.BranchId.HasValue && request.BranchId.Value != driver.BranchId)
            {
                return new EmergencyResult(EmergencyResultStatus.BranchMismatch);
            }

            if (driver.IsAvailable != true ||
                await HasActiveRequestAsync(driver.DriverId, emergencyRequestId))
            {
                return new EmergencyResult(EmergencyResultStatus.DriverUnavailable);
            }

            EmergencyTruck? truck = null;
            if (!string.IsNullOrWhiteSpace(truckLicencePlate))
            {
                var truckPlate = truckLicencePlate.Trim();
                truck = await _context.EmergencyTrucks
                    .SingleOrDefaultAsync(item => item.LicencePlate == truckPlate);
                if (truck is null)
                {
                    return new EmergencyResult(EmergencyResultStatus.TruckNotFound);
                }

                if (!truck.IsAvailable)
                {
                    return new EmergencyResult(EmergencyResultStatus.TruckUnavailable);
                }

                if (truck.BranchId != driver.BranchId)
                {
                    return new EmergencyResult(EmergencyResultStatus.BranchMismatch);
                }
            }
            else
            {
                truck = await _context.EmergencyTrucks
                    .Where(item => item.BranchId == driver.BranchId && item.IsAvailable)
                    .OrderByDescending(item => item.DriverId == driver.DriverId)
                    .ThenBy(item => item.LicencePlate)
                    .FirstOrDefaultAsync();
            }

            request.DriverId = driver.DriverId;
            request.BranchId ??= driver.BranchId;
            request.TruckLicencePlate = truck?.LicencePlate;
            request.StatusEmergency = StatusEmergency.assigned;
            request.UpdatedAt = DateTime.UtcNow;
            driver.IsAvailable = false;
            // Customer tracking should wait for a fresh GPS fix from this job.
            driver.Latitude = null;
            driver.Longitude = null;
            if (truck is not null)
            {
                truck.IsAvailable = false;
            }

            // RowVersion + Serializable transaction guarantee only one driver wins if two accept concurrently.
            await _context.SaveChangesAsync();

            if (transaction is not null)
            {
                await transaction.CommitAsync();
            }
        }
        catch (Exception ex) when (ConcurrencyExceptionHelper.IsConcurrencyOrDeadlock(ex))
        {
            return new EmergencyResult(EmergencyResultStatus.Conflict);
        }

        var result = await LoadResultAsync(emergencyRequestId);
        if (result.Request is not null)
        {
            var customerUserId = await GetCustomerUserIdAsync(emergencyRequestId);
            await BroadcastEmergencyAsync("EmergencyRequestUpdated", result.Request, customerUserId, request.BranchId ?? driver.BranchId);
            //here we send to the customer and the all drivers for that branch the requst will dissapers and will be only on the driver that accepted it
        }

        return result;
    }

    // ------------------------------------------------------------------
    // Helpers
    // ------------------------------------------------------------------

    public IQueryable<EmergencyRequest> RequestsWithDetails()
    {
        return _context.EmergencyRequests
            .Include(request => request.CarLicencePlateNavigation)
                .ThenInclude(car => car.Customer)
            .Include(request => request.Branch)
            .Include(request => request.Driver)
                .ThenInclude(driver => driver!.Branch)
            .Include(request => request.Truck);
    }

    private async Task<int?> FindNearestBranchIdAsync(double latitude, double longitude)
    {
        var branches = await _context.ServiceBranches
            .AsNoTracking()
            .Where(b => b.Latitude.HasValue && b.Longitude.HasValue)
            .Select(b => new { b.BranchId, Latitude = b.Latitude!.Value, Longitude = b.Longitude!.Value })
            .ToListAsync();

        if (branches.Count == 0)
        {
            return null;
        }

        return branches
            .OrderBy(b => GeoHelper.DistanceKm(latitude, longitude, b.Latitude, b.Longitude))//here we take the diatnce and calculate the nearest branch and return the branch id
            .ThenBy(b => b.BranchId)
            .First()
            .BranchId;//sort and return the nearest branch id
    }

    private Task<string?> GetCustomerUserIdAsync(int emergencyRequestId)
    {
        return _context.EmergencyRequests
            .AsNoTracking()
            .Where(r => r.EmergencyRequestId == emergencyRequestId)
            .Select(r => r.CarLicencePlateNavigation.Customer.UserId)
            .FirstOrDefaultAsync();
    }

    private async Task BroadcastEmergencyAsync(
        string eventName,
        EmergencyRequestViewModel payload,
        string? customerUserId,
        int? branchId)
    {
        if (!string.IsNullOrWhiteSpace(customerUserId))
        {
            var customerGroup = _notificationHub.Clients.Group(NotificationHub.GroupName(customerUserId));
            await customerGroup.SendAsync(eventName, payload);//this is for the map in the customer app to update the status of the emergency request and also for the driver to update the status of the emergency request

            // Driver/job status changes should notify the customer; GPS pings use a
            // separate direct event and therefore never create notification noise.
            if (eventName == "EmergencyRequestUpdated")// this is for the bell in the customer app 
            {
                var message = GetCustomerStatusMessage(payload.Status);
                var customerId = await _context.Customers
                    .Where(customer => customer.UserId == customerUserId)
                    .Select(customer => (int?)customer.CustomerId)
                    .FirstOrDefaultAsync();
                EmergencyNotification? notification = null;
                if (customerId.HasValue)
                {
                    notification = new EmergencyNotification
                    {
                        CustomerId = customerId.Value,
                        EmergencyRequestId = payload.EmergencyRequestId,
                        Status = payload.Status,
                        Message = message,
                        CreatedAt = DateTime.UtcNow
                    };
                    _context.EmergencyNotifications.Add(notification);
                    await _context.SaveChangesAsync();
                }

                await customerGroup.SendAsync("EmergencyStatusChanged", new
                {
                    emergencyNotificationId = notification?.EmergencyNotificationId,
                    emergencyRequestId = payload.EmergencyRequestId,
                    status = payload.Status,
                    message,
                    createdAt = notification?.CreatedAt ?? payload.UpdatedAt,
                    isRead = false
                });
            }
        }

        if (branchId.HasValue)
        {
            await _notificationHub.Clients
                .Group(NotificationHub.BranchGroupName(branchId.Value))
                .SendAsync(eventName, payload);
        }
    }

    private static string GetCustomerStatusMessage(string status) => status.ToLowerInvariant() switch
    {
        "assigned" or "confirmed" => "A driver has accepted your emergency request.",
        "ontheway" => "Your driver is on the way to your location.",
        "arrived" => "Your driver has arrived at your location.",
        "arrivedtobranch" => "Your car has arrived at the branch. The emergency will close after the service is completed.",
        "completed" => "Your emergency assistance is complete.",
        "cancelled" => "Your emergency request was cancelled.",
        _ => $"Your emergency request is now {status}."
    };

    public static IQueryable<EmergencyRequest> ApplyFilters(
        IQueryable<EmergencyRequest> requests,
        EmergencyRequestListQueryDto query)
    {
        if (query.Status.HasValue)
        {
            var status = query.Status.Value;
            requests = requests.Where(request => request.StatusEmergency == status);
        }

        if (query.FromDate.HasValue)
        {
            var from = query.FromDate.Value.ToDateTime(TimeOnly.MinValue);
            requests = requests.Where(request => request.EmergenctTime >= from);
        }

        if (query.ToDate.HasValue)
        {
            var toExclusive = query.ToDate.Value.AddDays(1).ToDateTime(TimeOnly.MinValue);
            requests = requests.Where(request => request.EmergenctTime < toExclusive);
        }

        return requests;
    }

    private Task<bool> HasActiveRequestAsync(int driverId, int exceptRequestId)
    {
        var activeStatuses = EmergencyStatusHelper.ActiveStatuses;
        return _context.EmergencyRequests.AnyAsync(request =>
            request.DriverId == driverId &&
            request.EmergencyRequestId != exceptRequestId &&
            activeStatuses.Contains(request.StatusEmergency));
    }

    private static void ReleaseDriverAndTruck(EmergencyRequest request)
    {
        if (request.Driver is not null)
        {
            request.Driver.IsAvailable = true;
        }

        if (request.Truck is not null)
        {
            request.Truck.IsAvailable = true;
        }
    }

    private async Task<bool> TrySaveAsync()
    {
        try
        {
            await _context.SaveChangesAsync();
            return true;
        }
        catch (Exception ex) when (ConcurrencyExceptionHelper.IsConcurrencyOrDeadlock(ex))
        {
            return false;
        }
    }

    private async Task<EmergencyResult> LoadResultAsync(int emergencyRequestId)
    {
        var request = await RequestsWithDetails()
            .AsNoTracking()
            .SingleAsync(item => item.EmergencyRequestId == emergencyRequestId);

        return new EmergencyResult(EmergencyResultStatus.Success, ToViewModel(request));
    }

    private static EmergencyCarViewModel ToCarViewModel(Car car)
    {
        return new EmergencyCarViewModel
        {
            LicencePlate = car.LicencesPlate,
            CarCompany = car.CarCompany,
            Model = car.Model,
            Color = car.Color
        };
    }

    private static EmergencyDriverViewModel? ToDriverSummary(Driver? driver, bool includePhone = false)
    {
        return driver is null
            ? null
            : new EmergencyDriverViewModel
            {
                DriverId = driver.DriverId,
                FullName = driver.FullName,
                PhoneNumber = includePhone ? driver.PhoneNumber : null
            };
    }

    private static DriverEmergencyBranchViewModel? ToBranchSummary(ServiceBranch? branch)
    {
        return branch is null
            ? null
            : new DriverEmergencyBranchViewModel
            {
                BranchId = branch.BranchId,
                BranchName = branch.BranchName,
                Latitude = branch.Latitude,
                Longitude = branch.Longitude
            };
    }

    private static EmergencyTruckSummaryViewModel? ToTruckSummary(EmergencyTruck? truck)
    {
        return truck is null
            ? null
            : new EmergencyTruckSummaryViewModel
            {
                LicencePlate = truck.LicencePlate,
                TruckCompany = truck.TruckCompany,
                TruckModel = truck.TruckModel
            };
    }

    public static EmergencyRequestViewModel ToViewModel(EmergencyRequest request)
    {
        GeoHelper.TryParse(request.Latitude, request.Longitude, out var latitude, out var longitude);

        // Live driver location is protected: only while the driver is heading to / at the customer.
        LocationViewModel? driverLocation = null;
        int? etaMinutes = null;
        var isLive = request.StatusEmergency is StatusEmergency.assigned or
            StatusEmergency.confirmed or
            StatusEmergency.onTheWay or
            StatusEmergency.arrived;

        if (isLive &&
            request.Driver is not null &&
            GeoHelper.TryParse(request.Driver.Latitude, request.Driver.Longitude,
                out var driverLatitude, out var driverLongitude))
        {
            driverLocation = new LocationViewModel
            {
                Latitude = driverLatitude,
                Longitude = driverLongitude
            };

            etaMinutes = request.StatusEmergency == StatusEmergency.arrived
                ? 0
                : GeoHelper.EstimateEtaMinutes(
                    GeoHelper.DistanceKm(driverLatitude, driverLongitude, latitude, longitude));
        }

        return new EmergencyRequestViewModel
        {
            EmergencyRequestId = request.EmergencyRequestId,
            RequestedAt = request.EmergenctTime,
            CarLicencePlate = request.CarLicencePlate,
            ProblemType = request.ProblemType,
            Description = request.Description,
            Latitude = latitude,
            Longitude = longitude,
            Status = request.StatusEmergency.ToApiName(),
            UpdatedAt = request.UpdatedAt,
            Car = ToCarViewModel(request.CarLicencePlateNavigation),
            Driver = ToDriverSummary(request.Driver, includePhone: isLive),
            Truck = ToTruckSummary(request.Truck),
            Branch = ToBranchSummary(request.Branch ?? request.Driver?.Branch),
            DriverLocation = driverLocation,
            EtaMinutes = etaMinutes,
            CancelledAt = request.CancelledAt,
            CancellationReason = request.CancellationReason
        };
    }

    private static DriverEmergencyRequestViewModel ToDriverViewModel(EmergencyRequest request, string userId)
    {
        GeoHelper.TryParse(request.Latitude, request.Longitude, out var latitude, out var longitude);

        var assignedToMe = request.Driver is not null && request.Driver.UserId == userId;
        var customer = request.CarLicencePlateNavigation.Customer;

        return new DriverEmergencyRequestViewModel
        {
            EmergencyRequestId = request.EmergencyRequestId,
            RequestedAt = request.EmergenctTime,
            Status = request.StatusEmergency.ToApiName(),
            ProblemType = request.ProblemType,
            Description = request.Description,
            Latitude = latitude,
            Longitude = longitude,
            AssignedToMe = assignedToMe,
            Customer = new DriverEmergencyCustomerViewModel
            {
                FullName = customer.FullName,
                // Contact details are only shared with the driver who owns the job.
                Phone = assignedToMe ? customer.Phone : null
            },
            Car = ToCarViewModel(request.CarLicencePlateNavigation),
            Driver = ToDriverSummary(request.Driver),
            Truck = ToTruckSummary(request.Truck),
            Branch = ToBranchSummary(request.Branch ?? request.Driver?.Branch),
            UpdatedAt = request.UpdatedAt
        };
    }
}

public enum EmergencyResultStatus
{
    Success,
    NotFound,
    Forbidden,
    CustomerNotFound,
    CarNotFound,
    InvalidProblemType,
    InvalidCoordinates,
    DuplicateActiveRequest,
    InvalidStatus,
    InvalidTransition,
    DriverNotFound,
    TruckNotFound,
    DriverUnavailable,
    TruckUnavailable,
    BranchMismatch,
    NotAssignable,
    AlreadyClosed,
    CannotCancelAfterArrival,
    DriverLocationUnavailable,
    DriverNotAtCustomer,
    Conflict
}

public record EmergencyResult(
    EmergencyResultStatus Status,
    EmergencyRequestViewModel? Request = null);
