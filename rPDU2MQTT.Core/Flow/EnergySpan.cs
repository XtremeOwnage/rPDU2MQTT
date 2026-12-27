namespace rPDU2MQTT.Core.Flow;

/// <summary>A calendar period. Weeks start on Sunday.</summary>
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

    /// <summary>Week by first day, month as 2026-12, year as 2026.</summary>
    public static string Key(EnergySpan span, DateOnly start)
        => start.ToString(span switch { EnergySpan.Week => "yyyy-MM-dd", EnergySpan.Month => "yyyy-MM", _ => "yyyy" });

    public static EnergySpan? Parse(string? name)
        => All.Where(s => string.Equals(s.ToString(), name, StringComparison.OrdinalIgnoreCase)).Select(s => (EnergySpan?)s).FirstOrDefault();
}

/// <summary>Stored totals of whole weeks, months and years.</summary>
public interface IEnergySummaries
{
    /// <summary>The last day summarised.</summary>
    DateOnly Through { get; }

    bool Covers(string node);

    /// <summary>Whether totals of this period are stored.</summary>
    bool Keeps(EnergySpan span, DateOnly start) => true;

    /// <summary>A node's stored totals and day counts, by period start. Null where there are none.</summary>
    Func<EnergySpan, DateOnly, (double Total, int Days)?> Read(string node);
}
