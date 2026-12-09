namespace rPDU2MQTT.Core.Flow;

/// <summary>Whether a requested moment is read from history or answered live.</summary>
public static class FlowMoment
{
    public static readonly TimeSpan Now = TimeSpan.FromMinutes(1);

    /// <summary>The moment to read from history, or null to answer live.</summary>
    public static DateTime? Historical(DateTime? atUtc, int spanDays, DateTime nowUtc)
        => atUtc is { } at && spanDays <= 1 && (nowUtc - at).Duration() <= Now ? null : atUtc;
}
