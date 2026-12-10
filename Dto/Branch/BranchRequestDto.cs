using System.ComponentModel.DataAnnotations;
using System.Linq;

namespace CSMS.Dto.Branch
{
    public class BranchRequestDto : IValidatableObject
    {
        [Required]
        [MaxLength(100)]
        public string BranchName { get; set; } = null!;

        [Required]
        [MaxLength(200)]
        public string BranchLocation { get; set; } = null!;

        [Range(-90, 90)]
        public double? Latitude { get; set; }

        [Range(-180, 180)]
        public double? Longitude { get; set; }

        /// <summary>HH:mm — hours 00-23, minutes 00-59. e.g. "08:00"</summary>
        [Required]
        [RegularExpression(@"^([01]\d|2[0-3]):[0-5]\d$",
            ErrorMessage = "OpenTime must be a valid time in HH:mm format (e.g. 08:00). Hours 00-23, minutes 00-59.")]
        public string OpenTime { get; set; } = null!;

        /// <summary>HH:mm — hours 00-23, minutes 00-59. e.g. "22:00"</summary>
        [Required]
        [RegularExpression(@"^([01]\d|2[0-3]):[0-5]\d$",
            ErrorMessage = "CloseTime must be a valid time in HH:mm format (e.g. 22:00). Hours 00-23, minutes 00-59.")]
        public string CloseTime { get; set; } = null!;

        [Required]
        public DateOnly OpeningDate { get; set; }

        /// <summary>Weekly days off, using DayOfWeek values (Sunday = 0). Defaults to Friday and Saturday.</summary>
        public List<int> ClosedDays { get; set; } = [5, 6];

        /// <summary>Optional EmployeeId of the branch manager. Send null if no manager yet.</summary>
        public int? ManagerId { get; set; }

        public IEnumerable<ValidationResult> Validate(ValidationContext validationContext)
        {
            if (ClosedDays is null || ClosedDays.Any(day => day < 0 || day > 6))
            {
                yield return new ValidationResult("ClosedDays must contain weekday values from 0 (Sunday) to 6 (Saturday).", [nameof(ClosedDays)]);
                yield break;
            }

            if (ClosedDays.Distinct().Count() != ClosedDays.Count)
                yield return new ValidationResult("ClosedDays must not contain duplicate days.", [nameof(ClosedDays)]);
        }
    }
}
