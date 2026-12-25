namespace rPDU2MQTT.Core.Flow;

/// <summary>What has been accumulated for one node so far.</summary>
/// <param name="LastSampleUtc">When the last usable sample was taken; default when there is none yet.</param>
/// <param name="LastPowerW">The power at that sample, in watts.</param>
/// <param name="PeriodStartKWh"><see cref="KWh"/> as it read when the current period began.</param>
/// <param name="Bridged">Advanced from power while the counter was missing; the counter's next reading re-baselines.</param>
/// <param name="PeriodPartial">Tracking began after the current period started, so its total misses part of it.</param>
/// <param name="Source">The binding <paramref name="LastCounterKWh"/> was read from; null when not recorded.</param>
/// <param name="SourceChangedIn">The period in which <paramref name="Source"/> last changed.</param>
public readonly record struct EnergyState(
    double KWh,
    DateTime LastSampleUtc,
    double LastPowerW,
    double UnmeasuredSeconds,
    string? PeriodKey = null,
    double PeriodStartKWh = 0,
    double? LastCounterKWh = null,
    double? PendingResetKWh = null,
    bool Bridged = false,
    bool PeriodPartial = false,
    string? Source = null,
    string? SourceChangedIn = null)
{
    public static readonly EnergyState Empty = new(0, default, 0, 0);

    /// <summary>Energy accrued since the current period began.</summary>
    public double PeriodKWh => Math.Max(0, KWh - PeriodStartKWh);
}

/// <summary>Turns a series of power readings into accumulated energy.</summary>
public static class EnergyIntegrator
{
    /// <summary>How far from the period start a reading still counts as the opening one.</summary>
    public static readonly TimeSpan BoundarySlack = TimeSpan.FromMinutes(15);

    /// <summary>A rise this small over a gap is booked to the current period.</summary>
    private const double UnsplitRiseKWh = 0.1;

    /// <summary>Start a new period if <paramref name="periodKey"/> has moved on.</summary>
    public static EnergyState Roll(EnergyState prev, string? periodKey)
        => periodKey is null || string.Equals(prev.PeriodKey, periodKey, StringComparison.Ordinal)
            ? prev
            : prev with { PeriodKey = periodKey, PeriodStartKWh = prev.KWh, PeriodPartial = prev.PeriodKey is null };

    /// <summary>Drop the counter baseline when the counter is read from a different binding.</summary>
    public static EnergyState Rebind(EnergyState prev, string? source, string? periodKey)
    {
        if (source is null || string.Equals(prev.Source, source, StringComparison.Ordinal)) return prev;

        // Nothing held yet, or a counter saved before bindings were recorded.
        if (prev.Source is null && (prev.LastSampleUtc == default || prev.LastCounterKWh is not null))
            return prev with { Source = source };

        return prev with { Source = source, SourceChangedIn = periodKey, LastCounterKWh = null, PendingResetKWh = null };
    }

    /// <summary>Fold one power reading into the running total.</summary>
    public static EnergyState Accumulate(EnergyState prev, double powerW, DateTime nowUtc, TimeSpan maxGap, string? periodKey = null)
    {
        prev = Roll(prev, periodKey);

        // First ever sample: nothing to integrate over, just remember where we started.
        if (prev.LastSampleUtc == default)
            return prev with { LastSampleUtc = nowUtc, LastPowerW = powerW };

        var seconds = (nowUtc - prev.LastSampleUtc).TotalSeconds;

        // Time not moving forward (a duplicate sample, or a clock stepping backwards) contributes nothing.
        if (seconds <= 0)
            return prev with { LastPowerW = powerW };

        if (seconds > maxGap.TotalSeconds)
            return prev with
            {
                LastSampleUtc = nowUtc,
                LastPowerW = powerW,
                UnmeasuredSeconds = prev.UnmeasuredSeconds + seconds,
            };

        // Trapezoidal: power is assumed to move linearly between two nearby samples.
        var averageW = (prev.LastPowerW + powerW) / 2;
        var kWh = averageW * seconds / 3_600_000;

        return prev with
        {
            KWh = prev.KWh + kWh,
            LastSampleUtc = nowUtc,
            LastPowerW = powerW,
        };
    }

    /// <summary>Fold in a reading of a counter someone else maintains — a PDU outlet's lifetime kWh from firmware.</summary>
    /// <param name="periodStartUtc">When the current period began; null skips the check for a gap across it.</param>
    public static EnergyState Observe(EnergyState prev, double counterKWh, DateTime nowUtc, string? periodKey = null, DateTime? periodStartUtc = null)
    {
        // A negative counter is not a reading of anything; ignore it rather than let it define a baseline.
        if (double.IsNaN(counterKWh) || double.IsInfinity(counterKWh) || counterKWh < 0)
            return prev;

        var state = Roll(prev, periodKey);

        var silentAcrossStart = periodStartUtc is { } start
            && prev.PeriodKey is not null && prev.PeriodKey != state.PeriodKey
            && prev.LastSampleUtc < start - BoundarySlack;
        var late = silentAcrossStart && nowUtc > periodStartUtc!.Value + BoundarySlack;

        if (prev.LastCounterKWh is not { } last)
            return state with { LastCounterKWh = counterKWh, LastSampleUtc = nowUtc, PeriodPartial = state.PeriodPartial || late };

        // The rise over the gap belongs partly to earlier periods, in unknown shares.
        if (silentAcrossStart && counterKWh - last > UnsplitRiseKWh)
            return state with
            {
                KWh = state.KWh + (counterKWh - last),
                PeriodStartKWh = state.KWh + (counterKWh - last),
                PeriodPartial = late,
                LastCounterKWh = counterKWh,
                LastSampleUtc = nowUtc,
                PendingResetKWh = null,
            };

        // Back above the mark: an ordinary rise, and any dip before it is forgotten as the noise it was.
        if (counterKWh >= last)
            return state with
            {
                KWh = state.KWh + (counterKWh - last),
                LastCounterKWh = counterKWh,
                LastSampleUtc = nowUtc,
                PendingResetKWh = null,
            };

        // Below the mark.
        if (state.PendingResetKWh is not { } pending)
            return state with { PendingResetKWh = counterKWh, LastSampleUtc = nowUtc };

        // A second one confirms the counter really did restart.
        return state with
        {
            LastCounterKWh = counterKWh,
            PendingResetKWh = null,
            LastSampleUtc = nowUtc,
        };
    }
}
