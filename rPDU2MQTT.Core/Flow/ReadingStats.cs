namespace rPDU2MQTT.Core.Flow;

/// <summary>Stats of a reading over a period. The average is time-weighted.</summary>
public sealed record ReadingStats(double Min, DateTime MinAt, double Max, DateTime MaxAt, double Avg, double Last, double CoveredSeconds)
{
    /// <summary>90th percentile, or NaN when not calculated.</summary>
    public double P90 { get; init; } = double.NaN;

    /// <summary>Combines parts, oldest first. The p90 is kept only for a single part.</summary>
    public static ReadingStats? Merge(IEnumerable<ReadingStats> parts)
    {
        ReadingStats? all = null;
        foreach (var p in parts)
            all = all is null ? p : new(
                Math.Min(all.Min, p.Min), p.Min < all.Min ? p.MinAt : all.MinAt,
                Math.Max(all.Max, p.Max), p.Max > all.Max ? p.MaxAt : all.MaxAt,
                (all.Avg * all.CoveredSeconds + p.Avg * p.CoveredSeconds) / (all.CoveredSeconds + p.CoveredSeconds),
                p.Last, all.CoveredSeconds + p.CoveredSeconds);
        return all;
    }

    /// <summary>90th percentile. Sorts <paramref name="values"/>.</summary>
    public static double NinetiethPercentile(List<double> values)
    {
        if (values.Count == 0) return double.NaN;
        values.Sort();
        return values[(int)Math.Ceiling(values.Count * 0.9) - 1];
    }

    public double Of(ReadingStat stat) => stat switch
    {
        ReadingStat.Min => Min,
        ReadingStat.Max => Max,
        ReadingStat.Avg => Avg,
        ReadingStat.P90 => P90,
        _ => Last,
    };
}

public enum ReadingStat { Last, Avg, Min, Max, P90 }
