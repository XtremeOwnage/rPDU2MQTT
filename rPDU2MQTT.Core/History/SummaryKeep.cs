using rPDU2MQTT.Core.Flow;

namespace rPDU2MQTT.Core.History;

/// <summary>How many days each summary is kept; 0 stores none. A year of them is dropped at once.</summary>
public sealed record SummaryKeep(int Day = 36500, int Week = 36500, int Month = 36500, int Year = 36500)
{
    public static SummaryKeep From(Models.Config.HistoryConfig h) => new(h.LocalDayKeepDays,
        h.LocalWeekSummaries ? h.LocalWeekKeepDays : 0, h.LocalMonthSummaries ? h.LocalMonthKeepDays : 0, h.LocalYearSummaries ? h.LocalYearKeepDays : 0);

    public int Of(EnergySpan? span) => span switch { null => Day, EnergySpan.Week => Week, EnergySpan.Month => Month, _ => Year };

    /// <summary>Are the summaries of periods that began in <paramref name="year"/> stored?</summary>
    public bool Keeps(EnergySpan? span, int year, DateOnly today)
        => Of(span) > 0 && new DateOnly(year + 1, 1, 1).DayNumber >= today.DayNumber - Of(span);
}

/// <summary>What the store holds of one resolution or summary.</summary>
public sealed record StoredTier(string Name, int Series, int Files, long Records, long Bytes, DateTime? Oldest, int KeepDays);

/// <summary>What the store holds, and how far its summaries are.</summary>
public sealed record StoredHistory(IReadOnlyList<StoredTier> Tiers, int Series, int UpToDate, DateOnly? EnergyThrough, bool RebuildAsked, DateTime At);
