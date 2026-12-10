using System.Data;
using CSMS.Data;
using CSMS.Dto.Common;
using CSMS.Dto.NotificationDto;
using CSMS.Dto.Visit;
using CSMS.Enums;
using CSMS.Helper;
using CSMS.Helpers;
using CSMS.Hubs;
using CSMS.Models;
using Microsoft.AspNetCore.SignalR;
using Microsoft.EntityFrameworkCore;

namespace CSMS.service.Visits
{
    /// <summary>
    /// Concrete implementation of <see cref="IVisitService"/>.
    /// Handles all booking and visit business logic.
    /// </summary>
    public class VisitService : IVisitService
    {
        private readonly ApplicationDbContext _context;
        private readonly IHubContext<NotificationHub> _notificationHub;

        public VisitService(
            ApplicationDbContext context,
            IHubContext<NotificationHub> notificationHub)
        {
            _context = context;
            _notificationHub = notificationHub;
        }

        // ════════════════════════════════════════════════════════════════
        // BOOKINGS
        // ════════════════════════════════════════════════════════════════

        /// <inheritdoc/>
        public async Task<BookingResponseDto> CreateBookingAsync(string customerId, BookingRequestDto dto)
        {
            // 1. Car must exist
            var car = await _context.Cars
                .AsNoTracking()
                .FirstOrDefaultAsync(c => c.LicencesPlate == dto.CarLicencePlate&& c.Customer.UserId == customerId);
            if (car is null)
                throw new InvalidOperationException($"Car with licence plate '{dto.CarLicencePlate}' was not found.");

            // 2. Every requested product must be available from the selected branch.
            List<int> productIds = dto.ServiceProductIds is { Count: > 0 }
                ? dto.ServiceProductIds
                : dto.ServiceProductId.HasValue ? [dto.ServiceProductId.Value] : [];
            if (productIds.Count == 0 || productIds.Any(id => id <= 0))
                throw new InvalidOperationException("Select at least one valid service product.");
            if (productIds.Distinct().Count() != productIds.Count)
                throw new InvalidOperationException("Duplicate service products are not allowed.");

            // 3. Enforce branch opening days and same-day closing cutoff on the server.
            var branch = await _context.ServiceBranches
                .AsNoTracking()
                .FirstOrDefaultAsync(b => b.BranchId == dto.BranchId);
            if (branch is null)
                throw new InvalidOperationException("The selected service branch was not found.");

            var cairoNow = CairoNow();
            var today = DateOnly.FromDateTime(cairoNow);
            if (dto.ServiceDate < today)
                throw new InvalidOperationException("Service date must not be in the past.");
            if (BranchDaysOff.Parse(branch.ClosedDaysJson).Contains((int)dto.ServiceDate.DayOfWeek))
                throw new InvalidOperationException("The selected branch is closed on this day. Choose another available day.");
            if (dto.ServiceDate == today && TimeOnly.FromDateTime(cairoNow) >= branch.CloseTime)
                throw new InvalidOperationException("This branch is closed for new bookings today. Choose the next available day.");

            await using var transaction = _context.Database.IsRelational()
                ? await _context.Database.BeginTransactionAsync(IsolationLevel.Serializable)
                : null;

            // 4. No existing open visit for the same car (checked inside Serializable tx to prevent race duplicates)
            var conflictExists = await _context.Visits.AnyAsync(v =>
                v.CarId == dto.CarLicencePlate &&
                v.Status != Status.Completed &&
                v.Status != Status.Cancelled);
            if (conflictExists)
                throw new InvalidOperationException(
                    $"Car '{dto.CarLicencePlate}' already has an open visit on {dto.ServiceDate}.");

            // Atomically reserve 1 unit of each selected product from branch inventory
            await ReserveBranchStockAsync(dto.BranchId, productIds);

            // Create Visit — EmployeeId = null until assigned via PUT /visits/{id}/assignment
            var visit = new Visit
            {
                CarId       = dto.CarLicencePlate,
                BranchId    = dto.BranchId,
                ServiceDate = dto.ServiceDate,
                Status      = Status.Entered,
            };
            _context.Visits.Add(visit);
            await _context.SaveChangesAsync();  // get VisitId

            // Create one initial Service record for each product chosen by the customer.
            var services = productIds.Select(productId => new Service
            {
                VisitId       = visit.VisitId,
                ProductId     = productId,
                ServiceDate   = DateTime.UtcNow,
                StatusService = StatusService.normal,
                Description   = dto.CustomerNotes ?? string.Empty,
                Approved      = true,
            }).ToList();
            _context.Services.AddRange(services);
            await _context.SaveChangesAsync();

            if (transaction is not null)
                await transaction.CommitAsync();

            return new BookingResponseDto
            {
                VisitId          = visit.VisitId,
                BookingReference = $"CSMS-{visit.VisitId}",
                CarLicencePlate  = visit.CarId,
                BranchId         = visit.BranchId,
                ServiceDate      = visit.ServiceDate,
                Status           = VisitStatusHelper.ToApiString(visit.Status),
            };
        }

        private static DateTime CairoNow()
        {
            var zoneId = OperatingSystem.IsWindows() ? "Egypt Standard Time" : "Africa/Cairo";
            var cairo = TimeZoneInfo.FindSystemTimeZoneById(zoneId);
            return TimeZoneInfo.ConvertTimeFromUtc(DateTime.UtcNow, cairo);
        }

        /// <inheritdoc/>
        public async Task<PagedResult<VisitListItemDto>> GetBookingsAsync(
            string customerId,
            string? status,
            DateOnly? fromDate,
            DateOnly? toDate,
            string? carLicencePlate,
            int page,
            int pageSize)
        {
            var query = _context.Visits
                .Include(v => v.Car)
                .Include(v => v.Branch)
                .Include(v => v.Employee)
                .Include(v => v.Services)
                .Where(v => v.Car.Customer.UserId == customerId)
                .AsNoTracking();

            // Optional filters
            if (!string.IsNullOrWhiteSpace(status))
            {
                var enumStatus = VisitStatusHelper.FromApiString(status);
                if (enumStatus.HasValue)
                    query = query.Where(v => v.Status == enumStatus.Value);
            }

            if (fromDate.HasValue)
                query = query.Where(v => v.ServiceDate >= fromDate.Value);

            if (toDate.HasValue)
                query = query.Where(v => v.ServiceDate <= toDate.Value);

            if (!string.IsNullOrWhiteSpace(carLicencePlate))
                query = query.Where(v => v.CarId == carLicencePlate);

            var totalCount = await query.CountAsync();

            var visits = await query
                .OrderByDescending(v => v.ServiceDate)
                .ThenByDescending(v => v.VisitId)
                .Skip((page - 1) * pageSize)
                .Take(pageSize)
                .ToListAsync();

            return new PagedResult<VisitListItemDto>
            {
                Page       = page,
                PageSize   = pageSize,
                TotalCount = totalCount,
                Data       = visits.Select(MapToListItem).ToList(),
            };
        }

        /// <inheritdoc/>
        public async Task<VisitDetailDto?> GetBookingDetailAsync(string customerId, int visitId)
        {//this we can get the visit details when i press on it 
            var visit = await _context.Visits
                .Include(v => v.Car)
                .Include(v => v.Branch)
                .Include(v => v.Employee)
                .Include(v => v.Services)
                    .ThenInclude(s => s.Product)
                .AsNoTracking()
                .FirstOrDefaultAsync(v => v.VisitId == visitId&& v.Car.Customer.UserId == customerId);

            return visit is null ? null : MapToDetail(visit);
        }

        /// <inheritdoc/>
        public async Task<BookingResponseDto?> CancelBookingAsync(string customerId, int visitId, string? reason)
        {
            // Serialize cancellation with employee claims/status changes so inventory
            // is restored only when this customer actually cancels an unclaimed visit.
            await using var transaction = _context.Database.IsRelational()
                ? await _context.Database.BeginTransactionAsync(IsolationLevel.Serializable)
                : null;

            var visit = await _context.Visits
                .Include(v => v.Services)
                .FirstOrDefaultAsync(v =>
                    v.VisitId == visitId &&
                    v.Car.Customer.UserId == customerId);
            if (visit is null) return null;

            if (visit.Status != Status.Entered)
                throw new InvalidOperationException("Only visits that are still waiting to start can be cancelled.");

            // Restock every approved/reserved product back to the branch inventory
            var reservedProductIds = visit.Services
                .Where(s => s.Approved)
                .Select(s => s.ProductId)
                .ToList();
            await RestockBranchStockAsync(visit.BranchId, reservedProductIds);

            visit.Status = Status.Cancelled;

            // Optionally attach cancellation reason as a service note
            if (!string.IsNullOrWhiteSpace(reason))
            {
                var firstService = visit.Services.FirstOrDefault();
                if (firstService is not null)
                    firstService.Description = $"[CANCELLED] {reason} | {firstService.Description}";
            }

            await _context.SaveChangesAsync();
            if (transaction is not null)
                await transaction.CommitAsync();

            await NotifyVisitStatusChangedAsync(customerId, visit.VisitId, visit.Status);

            return new BookingResponseDto
            {
                VisitId          = visit.VisitId,
                BookingReference = $"CSMS-{visit.VisitId}",
                CarLicencePlate  = visit.CarId,
                BranchId         = visit.BranchId,
                ServiceDate      = visit.ServiceDate,
                Status           = VisitStatusHelper.ToApiString(visit.Status),
            };
        }

        // ════════════════════════════════════════════════════════════════
        // VISITS (staff-side)
        // ════════════════════════════════════════════════════════════════

        /// <inheritdoc/>
        public async Task<PagedResult<VisitListItemDto>> GetVisitsAsync(
            string employeeUserId,
            string? status,
            DateOnly? fromDate,
            DateOnly? toDate,
            int page,
            int pageSize)
        {
            var query = _context.Visits
                .Include(v => v.Car)
                .Include(v => v.Branch)
                .Include(v => v.Employee)
                .Include(v => v.Services)
                .AsNoTracking()
                .AsQueryable();
            var emp= await _context.Employees.FirstOrDefaultAsync(e => e.UserId == employeeUserId);

            if (emp is null) return null;

            // Show employee visit queues only while the employee's assigned branch is open.
            var branch = await _context.ServiceBranches
                .AsNoTracking()
                .FirstOrDefaultAsync(b => b.BranchId == emp.BranchId);
            var cairoNow = CairoNow();
            var currentTime = TimeOnly.FromDateTime(cairoNow);
            var branchIsOpen = branch is not null
                && !BranchDaysOff.Parse(branch.ClosedDaysJson).Contains((int)cairoNow.DayOfWeek)
                && currentTime >= branch.OpenTime
                && currentTime < branch.CloseTime;

            if (!branchIsOpen)
            {
                return new PagedResult<VisitListItemDto>
                {
                    Page = page,
                    PageSize = pageSize,
                    TotalCount = 0,
                    Data = [],
                };
            }

            if (!string.IsNullOrWhiteSpace(employeeUserId))
                query = query.Where(v =>
                    (v.BranchId == emp.BranchId && v.EmployeeId == null &&
                     v.Status != Status.Completed && v.Status != Status.Cancelled) ||
                    v.EmployeeId == emp.EmployeeId);

            if (!string.IsNullOrWhiteSpace(status))
            {
                var enumStatus = VisitStatusHelper.FromApiString(status);
                if (enumStatus.HasValue)
                    query = query.Where(v => v.Status == enumStatus.Value);
            }

            if (fromDate.HasValue)
                query = query.Where(v => v.ServiceDate >= fromDate.Value);

            if (toDate.HasValue)
                query = query.Where(v => v.ServiceDate <= toDate.Value);

            var totalCount = await query.CountAsync();

            var visits = await query
                .OrderByDescending(v => v.ServiceDate)
                .ThenByDescending(v => v.VisitId)
                .Skip((page - 1) * pageSize)
                .Take(pageSize)
                .ToListAsync();

            return new PagedResult<VisitListItemDto>
            {
                Page       = page,
                PageSize   = pageSize,
                TotalCount = totalCount,
                Data       = visits.Select(MapToListItem).ToList(),
            };
        }

        /// <inheritdoc/>
        public async Task<VisitAssignmentResult> AssignEmployeeAsync(string employeeUserId, int visitId)
        {
            var employee = await _context.Employees
                .AsNoTracking()
                .FirstOrDefaultAsync(e => e.UserId == employeeUserId);

            if (employee is null)
                throw new InvalidOperationException($"Employee with id {employeeUserId} was not found.");

            // Make claim retries by the employee who already owns the visit idempotent.
            var alreadyOwnedVisit = await _context.Visits
                .Include(v => v.Car).ThenInclude(c => c.Customer)
                .Include(v => v.Branch)
                .Include(v => v.Employee)
                .Include(v => v.Services)
                .FirstOrDefaultAsync(v => v.VisitId == visitId && v.EmployeeId == employee.EmployeeId);
            if (alreadyOwnedVisit is not null)
                return new VisitAssignmentResult(VisitAssignmentOutcome.Assigned, MapToListItem(alreadyOwnedVisit));

            var claimed = await _context.Visits
                .Where(v => v.VisitId == visitId &&
                    v.EmployeeId == null &&
                    v.BranchId == employee.BranchId &&
                    v.Status != Status.Completed &&
                    v.Status != Status.Cancelled)
                .ExecuteUpdateAsync(update => update
                    .SetProperty(v => v.EmployeeId, employee.EmployeeId)
                    .SetProperty(v => v.Status, Status.UnderDIagnosis));//here if two requests come at the same time only one will succeed and the other will get 0 rows affected, so we can check if claimed == 0 to know if it was already claimed or not found
            //they make a lock for the row and only one will succeed, the other will get 0 rows affected, so we can check if claimed == 0 to know if it was already claimed or not found
            if (claimed == 0)
            {
                // Another request may have won while this request was waiting on the row.
                // If that winner was this same employee, return success for the retry.
                var currentVisit = await _context.Visits
                    .Include(v => v.Car).ThenInclude(c => c.Customer)
                    .Include(v => v.Branch)
                    .Include(v => v.Employee)
                    .Include(v => v.Services)
                    .FirstOrDefaultAsync(v => v.VisitId == visitId);
                if (currentVisit is null)
                    return new VisitAssignmentResult(VisitAssignmentOutcome.NotFound);
                if (currentVisit.EmployeeId == employee.EmployeeId)
                    return new VisitAssignmentResult(VisitAssignmentOutcome.Assigned, MapToListItem(currentVisit));

                return new VisitAssignmentResult(VisitAssignmentOutcome.AlreadyClaimed);
            }

            var visit = await _context.Visits
                .Include(v => v.Car).ThenInclude(c => c.Customer)
                .Include(v => v.Branch)
                .Include(v => v.Employee)
                .Include(v => v.Services)
                .FirstAsync(v => v.VisitId == visitId);
            return new VisitAssignmentResult(VisitAssignmentOutcome.Assigned, MapToListItem(visit));
        }

        /// <inheritdoc/>
        public async Task<EmployeeVisitCancellationResult> CancelVisitAsEmployeeAsync(string employeeUserId, int visitId)
        {
            var employeeId = await _context.Employees
                .AsNoTracking()
                .Where(employee => employee.UserId == employeeUserId)
                .Select(employee => (int?)employee.EmployeeId)
                .SingleOrDefaultAsync();
            if (!employeeId.HasValue)
                return new EmployeeVisitCancellationResult(EmployeeVisitCancellationOutcome.Forbidden);

            await using var transaction = _context.Database.IsRelational()
                ? await _context.Database.BeginTransactionAsync(IsolationLevel.Serializable)
                : null;

            var visit = await _context.Visits
                .Include(item => item.Car).ThenInclude(car => car.Customer)
                .Include(item => item.Branch)
                .Include(item => item.Employee)
                .Include(item => item.Services)
                .SingleOrDefaultAsync(item => item.VisitId == visitId);
            if (visit is null)
                return new EmployeeVisitCancellationResult(EmployeeVisitCancellationOutcome.NotFound);
            if (visit.EmployeeId != employeeId.Value)
                return new EmployeeVisitCancellationResult(EmployeeVisitCancellationOutcome.Forbidden);
            if (visit.Status == Status.Cancelled)
                return new EmployeeVisitCancellationResult(EmployeeVisitCancellationOutcome.AlreadyCancelled);

            // Items are still reserved before work starts. Once work is in progress or
            // completed, keep the stock deduction because some products may be used.
            if (visit.Status is not (Status.InProgress or Status.Completed))
            {
                var reservedProductIds = visit.Services
                    .Where(service => service.Approved)
                    .Select(service => service.ProductId)
                    .ToList();
                await RestockBranchStockAsync(visit.BranchId, reservedProductIds);
            }

            visit.Status = Status.Cancelled;
            await _context.SaveChangesAsync();
            if (transaction is not null)
                await transaction.CommitAsync();

            await NotifyVisitStatusChangedAsync(visit.Car.Customer.UserId, visit.VisitId, visit.Status);
            return new EmployeeVisitCancellationResult(
                EmployeeVisitCancellationOutcome.Cancelled,
                MapToListItem(visit));
        }

        /// <inheritdoc/>
        public async Task<VisitListItemDto?> UpdateStatusAsync(int visitId, StatusUpdateDto dto)
        {
            var newStatus = VisitStatusHelper.FromApiString(dto.Status);
            if (!newStatus.HasValue)
                throw new InvalidOperationException(
                    $"'{dto.Status}' is not a valid status. Valid values: " +
                    string.Join(", ", VisitStatusHelper.ValidApiStrings));
            if (newStatus.Value == Status.Cancelled)
                throw new InvalidOperationException("Use the authorized visit cancellation action to cancel a visit.");

            await using var transaction = _context.Database.IsRelational()
                ? await _context.Database.BeginTransactionAsync(IsolationLevel.Serializable)
                : null;

            var visit = await _context.Visits
                .Include(v => v.Car)
                    .ThenInclude(c => c.Customer)
                .Include(v => v.Branch)
                .Include(v => v.Employee)
                .Include(v => v.Services)
                .FirstOrDefaultAsync(v => v.VisitId == visitId);

            if (visit is null) return null;
            if (visit.Status == Status.Cancelled)
                throw new InvalidOperationException("A cancelled visit cannot be changed.");

            bool statusChanged = visit.Status != newStatus.Value;
            visit.Status = newStatus.Value;
            await _context.SaveChangesAsync();
            if (transaction is not null)
                await transaction.CommitAsync();

            if (statusChanged)
                await NotifyVisitStatusChangedAsync(visit.Car?.Customer?.UserId, visit.VisitId, visit.Status);

            return MapToListItem(visit);
        }

        /// <inheritdoc/>
        public async Task<DiagnosisResponseDto?> SubmitDiagnosisAsync(string employeeUserId, int visitId, DiagnosisDto dto)
        {
            await using var transaction = _context.Database.IsRelational()
                ? await _context.Database.BeginTransactionAsync(IsolationLevel.Serializable)
                : null;

            var visit = await _context.Visits
                .Include(v => v.Car)
                    .ThenInclude(car => car.Customer)
                .FirstOrDefaultAsync(v => v.VisitId == visitId && v.Employee != null &&
                    v.Employee.UserId == employeeUserId && v.Status != Status.Cancelled);

            if (visit is null) return null;

            var diagnosisProductIds = dto.Items
                .Where(item => item.ProductId.HasValue && item.ProductId.Value > 0)
                .Select(item => item.ProductId!.Value)
                .Distinct()
                .ToList();
            var customerSelectedProductIds = await _context.Services
                .AsNoTracking()
                .Where(service => service.VisitId == visitId && service.Approved)
                .Select(service => service.ProductId)
                .Distinct()
                .ToListAsync();
            var duplicateProductIds = diagnosisProductIds.Intersect(customerSelectedProductIds).ToList();
            if (duplicateProductIds.Count > 0)
                throw new InvalidOperationException(
                    $"Product(s) {string.Join(", ", duplicateProductIds)} were already selected by the customer for this booking.");

            if (diagnosisProductIds.Count > 0)
            {
                var availableProductIds = await _context.BranchProducts
                    .AsNoTracking()
                    .Where(branchProduct => branchProduct.BranchId == visit.BranchId &&
                        diagnosisProductIds.Contains(branchProduct.ProductId) && branchProduct.Quantity > 0)
                    .Select(branchProduct => branchProduct.ProductId)
                    .ToListAsync();
                var unavailableProductIds = diagnosisProductIds.Except(availableProductIds).ToList();
                if (unavailableProductIds.Count > 0)
                    throw new InvalidOperationException(
                        $"Product(s) {string.Join(", ", unavailableProductIds)} are not available at this visit's branch or are out of stock.");
            }

            visit.Status = Status.DiagnosesSentToCustomer;

            var createdServices = new List<Service>();
            int skippedCount = 0;

            foreach (var item in dto.Items)
            {
                // Skip items without a productId — Service.ProductId is non-nullable in the schema.
                if (!item.ProductId.HasValue || item.ProductId.Value <= 0)
                {
                    skippedCount++;
                    continue;
                }

                var svc = new Service
                {
                    VisitId       = visitId,
                    ProductId     = item.ProductId.Value,
                    ServiceDate   = DateTime.UtcNow,
                    Description   = item.Description,
                    StatusService = ParseSeverity(item.Severity),
                    Approved      = false,
                };
                _context.Services.Add(svc);
                createdServices.Add(svc);
            }

            await _context.SaveChangesAsync();
            if (transaction is not null)
                await transaction.CommitAsync();

            await NotifyVisitStatusChangedAsync(visit.Car?.Customer?.UserId, visit.VisitId, visit.Status);
            await NotifyCustomerDiagnosisReadyAsync(visit);

            // Load products for the response
            var productIds = createdServices.Select(s => s.ProductId).Distinct().ToList();
            var products = await _context.Products
                .Where(p => productIds.Contains(p.ProductId))
                .AsNoTracking()
                .ToDictionaryAsync(p => p.ProductId);

            return new DiagnosisResponseDto
            {
                VisitId          = visitId,
                Status           = VisitStatusHelper.ToApiString(visit.Status),
                SkippedItemCount = skippedCount,
                CreatedItems     = createdServices.Select(s => MapServiceToDto(s, products)).ToList(),
            };
        }

        /// <inheritdoc/>
        public async Task<ConfirmationResponseDto?> ProcessCustomerConfirmationAsync(string customerId,
            int visitId, CustomerConfirmationDto dto)
        {
            await using var transaction = _context.Database.IsRelational()
                ? await _context.Database.BeginTransactionAsync(IsolationLevel.Serializable)
                : null;

            var visit = await _context.Visits
                .Include(v => v.Services)
                .FirstOrDefaultAsync(v => v.VisitId == visitId && v.Car.Customer.UserId == customerId);
            if (visit is null) return null;

            if (visit.Status != Status.DiagnosesSentToCustomer)
                throw new InvalidOperationException("This visit is not waiting for customer confirmation.");

            var selectedIds = dto.ApprovedServiceIds
            .Concat(dto.RejectedServiceIds)
             .ToList();

            var serviceIds = visit.Services
                .Select(s => s.ServiceId)
                .ToList();

            if (!selectedIds.All(id => serviceIds.Contains(id)))
                throw new Exception("Invalid service IDs for this visit.");

            var newlyApprovedProductIds = visit.Services
                .Where(svc => !svc.Approved && dto.ApprovedServiceIds.Contains(svc.ServiceId))
                .Select(svc => svc.ProductId)
                .ToList();

            var newlyRejectedReservedProductIds = visit.Services
                .Where(svc => svc.Approved && dto.RejectedServiceIds.Contains(svc.ServiceId))
                .Select(svc => svc.ProductId)
                .ToList();

            await ReserveBranchStockAsync(visit.BranchId, newlyApprovedProductIds);
            await RestockBranchStockAsync(visit.BranchId, newlyRejectedReservedProductIds);

            foreach (var svc in visit.Services)
            {
                if (dto.ApprovedServiceIds.Contains(svc.ServiceId))
                    svc.Approved = true;
                else if (dto.RejectedServiceIds.Contains(svc.ServiceId))
                    svc.Approved = false;
            }

            // Move out of the confirmation state after the customer submits, even if all items are rejected.
            bool anyApproved = visit.Services.Any(s => dto.ApprovedServiceIds.Contains(s.ServiceId));
            visit.Status = anyApproved ? Status.InProgress : Status.serviceRejected;

            await _context.SaveChangesAsync();
            if (transaction is not null)
                await transaction.CommitAsync();

            await NotifyVisitStatusChangedAsync(customerId, visit.VisitId, visit.Status);

            return new ConfirmationResponseDto
            {
                VisitId       = visitId,
                Status        = VisitStatusHelper.ToApiString(visit.Status),
                ApprovedCount = dto.ApprovedServiceIds.Count,
                RejectedCount = dto.RejectedServiceIds.Count,
            };
        }

        private async Task ReserveBranchStockAsync(int branchId, IReadOnlyCollection<int> productIds)
        {
            if (productIds.Count == 0)
                return;

            var counts = productIds
                .GroupBy(id => id)
                .OrderBy(g => g.Key) // deterministic lock order to avoid deadlocks
                .ToList();

            if (_context.Database.IsRelational())
            {
                foreach (var group in counts)
                {
                    var productId = group.Key;
                    var needed = group.Count();
                    var affected = await _context.BranchProducts
                        .Where(bp => bp.BranchId == branchId && bp.ProductId == productId && bp.Quantity >= needed)
                        .ExecuteUpdateAsync(setters => setters.SetProperty(bp => bp.Quantity, bp => bp.Quantity - needed));

                    if (affected == 0)
                        throw new InvalidOperationException(
                            $"Product(s) {productId} are not available at branch {branchId} or are out of stock.");
                }
                return;
            }

            var distinctIds = counts.Select(g => g.Key).ToList();
            var entries = await _context.BranchProducts
                .Where(bp => bp.BranchId == branchId && distinctIds.Contains(bp.ProductId))
                .ToListAsync();
            var entryMap = entries.ToDictionary(bp => bp.ProductId);

            var insufficient = new List<int>();
            foreach (var group in counts)
            {
                if (!entryMap.TryGetValue(group.Key, out var entry) || entry.Quantity < group.Count())
                    insufficient.Add(group.Key);
            }

            if (insufficient.Count > 0)
                throw new InvalidOperationException(
                    $"Product(s) {string.Join(", ", insufficient)} are not available at branch {branchId} or are out of stock.");

            foreach (var group in counts)
            {
                entryMap[group.Key].Quantity -= group.Count();
            }
        }

        private async Task RestockBranchStockAsync(int branchId, IReadOnlyCollection<int> productIds)
        {
            if (productIds.Count == 0)
                return;

            var counts = productIds
                .GroupBy(id => id)
                .OrderBy(g => g.Key)
                .ToList();

            if (_context.Database.IsRelational())
            {
                foreach (var group in counts)
                {
                    var productId = group.Key;
                    var count = group.Count();
                    await _context.BranchProducts
                        .Where(bp => bp.BranchId == branchId && bp.ProductId == productId)
                        .ExecuteUpdateAsync(setters => setters.SetProperty(bp => bp.Quantity, bp => bp.Quantity + count));
                }
                return;
            }

            var distinctIds = counts.Select(g => g.Key).ToList();
            var entries = await _context.BranchProducts
                .Where(bp => bp.BranchId == branchId && distinctIds.Contains(bp.ProductId))
                .ToListAsync();

            var countMap = counts.ToDictionary(g => g.Key, g => g.Count());
            foreach (var entry in entries)
            {
                if (countMap.TryGetValue(entry.ProductId, out var count))
                    entry.Quantity += count;
            }
        }

        private async Task NotifyVisitStatusChangedAsync(string? customerUserId, int visitId, Status status)
        {
            if (string.IsNullOrWhiteSpace(customerUserId))
                return;

            int? notificationId = null;
            string? message = null;
            DateTime? createdAt = null;

            if (status == Status.Completed)//here only if the visit is completed status to send the notification 
            {
                var visitRecipients = await _context.Visits
                    .AsNoTracking()
                    .Where(visit => visit.VisitId == visitId && visit.Car.Customer.UserId == customerUserId)
                    .Select(visit => new
                    {
                        visit.Car.CustomerId,
                        visit.EmployeeId,
                        EmployeeName = visit.Employee == null ? null : visit.Employee.FullName
                    })
                    .FirstOrDefaultAsync();

                if (visitRecipients?.EmployeeId is int employeeId)
                {
                    message = string.IsNullOrWhiteSpace(visitRecipients.EmployeeName)
                        ? $"Your service visit CSMS-{visitId} has been completed by the service team."
                        : $"Your service visit CSMS-{visitId} has been completed by {visitRecipients.EmployeeName}.";

                    var notification = await _context.Notifications.FirstOrDefaultAsync(item =>
                        item.CustomerId == visitRecipients.CustomerId &&
                        item.VisitId == visitId &&
                        item.Message == message);

                    if (notification is null)
                    {
                        notification = new Notification
                        {
                            CustomerId = visitRecipients.CustomerId,
                            EmployeeId = employeeId,
                            VisitId = visitId,
                            Message = message,
                            IsRead = false,
                            CreatedAt = DateTime.UtcNow
                        };
                        _context.Notifications.Add(notification);
                        await _context.SaveChangesAsync();
                    }

                    notificationId = notification.NotificationId;
                    createdAt = notification.CreatedAt;
                }
            }

            await _notificationHub.Clients
                .Group(NotificationHub.GroupName(customerUserId))
                .SendAsync("VisitStatusChanged", new VisitStatusChangedNotification(
                    visitId,
                    VisitStatusHelper.ToApiString(status),
                    notificationId,
                    message,
                    createdAt));
        }

        private async Task NotifyCustomerDiagnosisReadyAsync(Visit visit)
        {
            var customerUserId = visit.Car.Customer.UserId;
            if (string.IsNullOrWhiteSpace(customerUserId) || !visit.EmployeeId.HasValue)
                return;

            var notification = new Notification
            {
                CustomerId = visit.Car.CustomerId,
                EmployeeId = visit.EmployeeId.Value,
                VisitId = visit.VisitId,
                Message = "A diagnosis is ready for your review.",
                IsRead = false,
                CreatedAt = DateTime.UtcNow
            };

            _context.Notifications.Add(notification);
            await _context.SaveChangesAsync();

            await _notificationHub.Clients
                .Group(NotificationHub.GroupName(customerUserId))
                .SendAsync("VisitDiagnosisReady", new VisitDiagnosisNotification(
                    notification.NotificationId,
                    visit.VisitId,
                    notification.Message,
                    notification.CreatedAt));
        }

        /// <inheritdoc/>
        public async Task<CompletionResponseDto?> CompleteVisitAsync(int visitId, CompletionDto dto)
        {
            await using var transaction = _context.Database.IsRelational()
                ? await _context.Database.BeginTransactionAsync(IsolationLevel.Serializable)
                : null;

            var visit = await _context.Visits
                .Include(v => v.Car)
                    .ThenInclude(c => c.Customer)
                .Include(v => v.Services)
                .FirstOrDefaultAsync(v => v.VisitId == visitId && v.Status != Status.DiagnosesSentToCustomer &&
                    v.Status != Status.Entered && v.Status != Status.Cancelled);

            if (visit is null) return null;

            // Update car odometer
            visit.Car.CurrentKm = dto.FinalKm;

            // Mark specified services as approved (completed)
            foreach (var svc in visit.Services)
            {
                if (dto.CompletedServiceIds.Contains(svc.ServiceId))
                    svc.Approved = true;
            }

            // Optionally store completion notes on first service
            if (!string.IsNullOrWhiteSpace(dto.CompletionNotes))
            {
                var firstSvc = visit.Services.FirstOrDefault();
                if (firstSvc is not null)
                    firstSvc.Description = $"[COMPLETED] {dto.CompletionNotes} | {firstSvc.Description}";
            }
            var request = await _context.EmergencyRequests
                .Where(i => i.CarLicencePlate == visit.Car.LicencesPlate &&
                            i.StatusEmergency == StatusEmergency.arrivedToBranch)
                .OrderByDescending(i => i.EmergencyRequestId)
                .FirstOrDefaultAsync();
            if (request is not null)
            {
                // The driver and truck were released when the car reached the
                // branch; completing service closes only the pending SOS record.
                request.StatusEmergency = StatusEmergency.completed;
                request.UpdatedAt = DateTime.UtcNow;
            }

            visit.Status = Status.Completed ;//if there is a emegency request for that car and this car is finoshed change the status of the emegency request 
            await _context.SaveChangesAsync();
            if (transaction is not null)
                await transaction.CommitAsync();

            await NotifyVisitStatusChangedAsync(visit.Car?.Customer?.UserId, visit.VisitId, visit.Status);

            return new CompletionResponseDto
            {
                VisitId = visitId,
                Status  = VisitStatusHelper.ToApiString(visit.Status),
                FinalKm = dto.FinalKm,
            };
        }

        /// <inheritdoc/>
        public async Task<List<ServiceItemDto>?> GetServicesAsync(int visitId)
        {
            var visitExists = await _context.Visits.AnyAsync(v => v.VisitId == visitId);
            if (!visitExists) return null;

            var services = await _context.Services
                .Include(s => s.Product)
                .Where(s => s.VisitId == visitId)
                .AsNoTracking()
                .ToListAsync();

            var productMap = services
                .Where(s => s.Product is not null)
                .Select(s => s.Product!)
                .DistinctBy(p => p.ProductId)
                .ToDictionary(p => p.ProductId);

            return services.Select(s => MapServiceToDto(s, productMap)).ToList();
        }

        // ════════════════════════════════════════════════════════════════
        // Private helpers
        // ════════════════════════════════════════════════════════════════

        private static VisitListItemDto MapToListItem(Visit v) => new()
        {
            VisitId          = v.VisitId,
            BookingReference = $"CSMS-{v.VisitId}",
            CarLicencePlate  = v.CarId,
            CarCompany       = v.Car?.CarCompany ?? string.Empty,
            CarModel         = v.Car?.Model ?? string.Empty,
            BranchId         = v.BranchId,
            BranchName       = v.Branch?.BranchName ?? string.Empty,
            ServiceDate      = v.ServiceDate,
            Status           = VisitStatusHelper.ToApiString(v.Status),
            CancellationReason = v.CancellationReason,
            EmployeeId       = v.EmployeeId,
            EmployeeName     = v.Employee?.FullName ?? string.Empty,
            ServiceCount     = v.Services?.Count ?? 0,
        };

        private static VisitDetailDto MapToDetail(Visit v) => new()
        {
            VisitId          = v.VisitId,
            BookingReference = $"CSMS-{v.VisitId}",
            Status           = VisitStatusHelper.ToApiString(v.Status),
            ServiceDate      = v.ServiceDate,
            Car = new CarSummaryDto
            {
                LicencePlate = v.CarId,
                Company      = v.Car?.CarCompany ?? string.Empty,
                Model        = v.Car?.Model ?? string.Empty,
            },
            Branch = new BranchSummaryDto
            {
                BranchId = v.BranchId,
                Name     = v.Branch?.BranchName ?? string.Empty,
            },
            Employee = new EmployeeSummaryInVisitDto
            {
                EmployeeId = v.EmployeeId,
                FullName   = v.Employee?.FullName ?? string.Empty,
            },
            CustomerNotes = v.Services?.FirstOrDefault()?.Description,
            Services      = v.Services?
                .Select(s => MapServiceToDto(s, null))
                .ToList() ?? [],
        };

        private static ServiceItemDto MapServiceToDto(
            Service s,
            Dictionary<int, Product>? productMap) => new()
        {
            ServiceId   = s.ServiceId,
            ServiceDate = s.ServiceDate,
            Product     = (productMap is not null && productMap.TryGetValue(s.ProductId, out var p))
                          || s.Product is not null
                ? new ProductInServiceDto
                {
                    ProductId = s.ProductId,
                    Name      = (productMap?.GetValueOrDefault(s.ProductId) ?? s.Product)?.Name ?? string.Empty,
                    Price     = (productMap?.GetValueOrDefault(s.ProductId) ?? s.Product)?.Price ?? 0,
                }
                : null,
            StatusService = SeverityToString(s.StatusService),
            Description   = s.Description ?? string.Empty,
            Approved      = s.Approved,
        };

        /// <summary>Converts the <see cref="StatusService"/> enum to an API-friendly string.</summary>
        private static string SeverityToString(StatusService ss) => ss switch
        {
            StatusService.crtical => "critical",
            StatusService.warning => "warning",
            StatusService.normal  => "normal",
            _                     => ss.ToString(),
        };

        /// <summary>Parses the API severity string into <see cref="StatusService"/>.</summary>
        private static StatusService ParseSeverity(string severity) =>
            severity.ToLowerInvariant() switch
            {
                "critical" => StatusService.crtical,
                "warning"  => StatusService.warning,
                "normal"   => StatusService.normal,
            };
    }
}
