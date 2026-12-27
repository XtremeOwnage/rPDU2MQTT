using System.ComponentModel;
using System.ComponentModel.DataAnnotations;

namespace rPDU2MQTT.Models.Config;

/// <summary>A string field whose choices are this host's time zones.</summary>
[AttributeUsage(AttributeTargets.Property)]
public sealed class TimeZoneChoicesAttribute : Attribute;

/// <summary>A setting whose choices are <c>FlowUnits.Metrics</c>.</summary>
public sealed class MetricChoicesAttribute : Attribute;

/// <summary>A setting shown read-only in the GUI, with the reason.</summary>
[AttributeUsage(AttributeTargets.Property)]
public sealed class NotEditableInGuiAttribute(string reason) : Attribute
{
    public string Reason { get; } = reason;
}

/// <summary>In the schema and CRD, but not in the GUI's forms.</summary>
[AttributeUsage(AttributeTargets.Property)]
public sealed class HiddenInGuiAttribute : Attribute;


/// <summary>Derives kWh from power for nodes without an energy reading.</summary>
public class EnergyAggregationConfig
{
    [DefaultValue(false)]
    [Description("Work out kWh from watts for nodes with no energy reading of their own. A node with a real energy reading keeps using it.")]
    public bool Enabled { get; set; }

    [DefaultValue(10)]
    [Description("Seconds between power samples, and between readings saved to local history. Shorter is more accurate for loads that switch on and off quickly.")]
    public int SampleIntervalSeconds { get; set; } = 10;

    /// <summary>Longest gap between samples that is integrated.</summary>
    [DefaultValue(60)]
    [Description("If power readings stop for longer than this many seconds, no kWh is counted for the gap.")]
    public int MaxGapSeconds { get; set; } = 60;

    /// <summary>Keep a daily total per node and outlet.</summary>
    [DefaultValue(true)]
    [Description("Keep a daily kWh total for every node and outlet, all starting at the same time of day. Lifetime totals are kept separately.")]
    public bool TrackPeriods { get; set; } = true;

    /// <summary>Time zone of the daily reset. Blank is the host's.</summary>
    [TimeZoneChoices]
    [Description("Time zone that decides when a day starts, e.g. \"America/Chicago\". Blank uses the server's, which is usually UTC in a container.")]
    public string? PeriodTimeZone { get; set; }

    /// <summary>Hour the day starts, in <see cref="PeriodTimeZone"/>.</summary>
    [DefaultValue(0)]
    [Range(0, 23)]
    [Description("Hour a new day starts, in the time zone above. 0 is midnight.")]
    public int PeriodStartHour { get; set; }
}
