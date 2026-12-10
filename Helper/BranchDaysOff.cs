using System.Text.Json;

namespace CSMS.Helper;

public static class BranchDaysOff
{
    public static List<int> Default { get; } = [5, 6];

    public static List<int> Parse(string? json)
    {
        if (string.IsNullOrWhiteSpace(json))
            return [.. Default];

        try
        {
            var days = JsonSerializer.Deserialize<List<int>>(json);
            return days is null
                ? [.. Default]
                : days.Where(day => day is >= 0 and <= 6).Distinct().Order().ToList();
        }
        catch (JsonException)
        {
            return [.. Default];
        }
    }

    public static string Serialize(IEnumerable<int>? days)
    {
        var normalizedDays = days?.Distinct().Order().ToList() ?? [.. Default];
        return JsonSerializer.Serialize(normalizedDays);
    }
}
