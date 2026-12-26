namespace rPDU2MQTT.Core.Flow;

/// <summary>A calendar period daily totals are added up over. Weeks run Sunday to Saturday.</summary>
public enum EnergySpan { Week, Month, Year }

public static class EnergySpans
{
    public static readonly IReadOnlyList<EnergySpan> All = [EnergySpan.Week, EnergySpan.Month, EnergySpan.Year];

    /// <summary>The first day of the period <paramref name="day"/> falls in.</summary>
    public static DateOnly StartOf(EnergySpan span, DateOnly day) => span switch
    {
        EnergySpan.Week => day.AddDays(-(int)day.DayOfWeek),
        EnergySpan.Month => new DateOnly(day.Year, day.Month, 1),
        _ => new DateOnly(day.Year, 1, 1),
    };

    public static DateOnly Next(EnergySpan span, DateOnly start) => span switch
    {
        EnergySpan.Week => start.AddDays(7),
        EnergySpan.Month => start.AddMonths(1),
        _ => start.AddYears(1),
    };

    /// <summary>A week by its first day, a month as 2026-12, a year as 2026.</summary>
    public static string Key(EnergySpan span, DateOnly start)
        => start.ToString(span switch { EnergySpan.Week => "yyyy-MM-dd", EnergySpan.Month => "yyyy-MM", _ => "yyyy" });

    public static EnergySpan? Parse(string? name)
        => All.Where(s => string.Equals(s.ToString(), name, StringComparison.OrdinalIgnoreCase)).Select(s => (EnergySpan?)s).FirstOrDefault();
}

/// <summary>Stored totals of whole weeks, months and years.</summary>
public interface IEnergySummaries
{
    /// <summary>The last day summarised. A whole period up to it with nothing stored had no readings.</summary>
    DateOnly Through { get; }

    bool Covers(string node);

    /// <summary>Are totals of this period stored? One that is not has to be added up from shorter ones.</summary>
    bool Keeps(EnergySpan span, DateOnly start) => true;

    /// <summary>A node's stored totals, by period and its first day: the total, and the days that had one. Null for a period without any.</summary>
    Func<EnergySpan, DateOnly, (double Total, int Days)?> Read(string node);
}
