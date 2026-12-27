namespace rPDU2MQTT.Core.Flow;

/// <summary>Period boundaries for <see cref="EnergyState.PeriodKWh"/>.</summary>
public static class EnergyPeriod
{
    /// <summary>Metric name of the period total. Separate from the lifetime <c>energy</c> counter.</summary>
    public const string Metric = "energy_d";

    /// <summary>Local time in <paramref name="zone"/>.</summary>
    public static DateTime Local(DateTime utc, TimeZoneInfo zone)
    {
        // DateTimes read from JSON are Unspecified; they are UTC.
        var instant = utc.Kind == DateTimeKind.Utc ? utc : DateTime.SpecifyKind(utc, DateTimeKind.Utc);
        return TimeZoneInfo.ConvertTimeFromUtc(instant, zone);
    }

    /// <summary>A local time as UTC. A time skipped by daylight saving becomes the next valid one.</summary>
    public static DateTime Instant(DateTime local, TimeZoneInfo zone)
    {
        var at = DateTime.SpecifyKind(local, DateTimeKind.Unspecified);
        while (zone.IsInvalidTime(at)) at = at.AddMinutes(15);
        return TimeZoneInfo.ConvertTimeToUtc(at, zone);
    }

    /// <summary>The key of the period <paramref name="utc"/> falls in.</summary>
    public static string KeyFor(DateTime utc, TimeZoneInfo zone, int startHour = 0)
        => Local(utc, zone).AddHours(-Clamp(startHour)).ToString("yyyy-MM-dd");

    /// <summary>When the current period ends.</summary>
    public static DateTime NextRollover(DateTime utc, TimeZoneInfo zone, int startHour = 0)
    {
        var hour = Clamp(startHour);
        var local = Local(utc, zone);
        // The start hour on the next period's date.
        var next = local.Date.AddHours(hour);
        if (next <= local) next = next.AddDays(1);
        return Instant(next, zone);
    }

    /// <summary>When the current period began.</summary>
    public static DateTime PeriodStart(DateTime utc, TimeZoneInfo zone, int startHour = 0)
    {
        var hour = Clamp(startHour);
        var local = Local(utc, zone);
        var start = local.Date.AddHours(hour);
        if (start > local) start = start.AddDays(-1);
        return Instant(start, zone);
    }

    /// <summary>The window of the period <paramref name="periodsBack"/> before the current one. 0 ends at <paramref name="utc"/>.</summary>
    public static (DateTime Start, DateTime End) Window(DateTime utc, TimeZoneInfo zone, int startHour, int periodsBack)
    {
        var start = PeriodStart(utc, zone, startHour);
        var end = utc;
        for (var i = 0; i < Math.Max(0, periodsBack); i++)
        {
            end = start.AddSeconds(-1);
            start = PeriodStart(end, zone, startHour);
        }
        return (start, end);
    }

    /// <summary>One instant per day for the last <paramref name="days"/> periods, oldest first.</summary>
    public static IReadOnlyList<(DateTime AtUtc, string Day, bool Complete)> RecentPeriodEnds(
        DateTime nowUtc, TimeZoneInfo zone, int startHour, int days)
    {
        var hour = Clamp(startHour);
        var count = Math.Max(1, days);
        var out_ = new List<(DateTime, string, bool)>(count);

        // The end of the current period, in local time.
        var local = Local(nowUtc, zone);
        var end = local.Date.AddHours(hour);
        if (end <= local) end = end.AddDays(1);

        for (var i = count - 1; i >= 1; i--)
        {
            var boundary = end.AddDays(-i);
            var at = Instant(boundary, zone).AddSeconds(-1);
            out_.Add((at, KeyFor(at, zone, hour), true));
        }
        out_.Add((nowUtc, KeyFor(nowUtc, zone, hour), false));
        return out_;
    }

    /// <summary>Out of range falls back to midnight.</summary>
    private static int Clamp(int startHour) => startHour is >= 0 and <= 23 ? startHour : 0;

    /// <summary>Time zones this host can resolve.</summary>
    public static IReadOnlyList<string> AvailableZones()
    {
        try
        {
            return TimeZoneInfo.GetSystemTimeZones().Select(z => z.Id).OrderBy(z => z, StringComparer.Ordinal).ToList();
        }
        catch (Exception)
        {
            return Array.Empty<string>();
        }
    }

    /// <summary>The IANA zone named by <paramref name="id"/>; the host's when blank or unknown.</summary>
    public static TimeZoneInfo Resolve(string? id, Action<string>? warn = null)
    {
        if (string.IsNullOrWhiteSpace(id)) return TimeZoneInfo.Local;
        try
        {
            return TimeZoneInfo.FindSystemTimeZoneById(id.Trim());
        }
        catch (Exception ex) when (ex is TimeZoneNotFoundException or InvalidTimeZoneException)
        {
            warn?.Invoke($"Unknown energy period time zone '{id}' ({ex.Message}); using the host's local zone "
                       + $"({TimeZoneInfo.Local.Id}) instead. Daily totals will roll over on that zone's midnight.");
            return TimeZoneInfo.Local;
        }
    }
}
