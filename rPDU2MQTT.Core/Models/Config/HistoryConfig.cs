using System.ComponentModel;
using System.ComponentModel.DataAnnotations;

namespace rPDU2MQTT.Models.Config;

/// <summary>Where past readings are read from, and what the bridge records itself.</summary>
public class HistoryConfig
{
    [DefaultValue(false)]
    [Description("Turns on history: past moments on Flow and Energy, and the Trends, Node Trends and Node Data charts.")]
    [FeatureToggle]
    public bool Enabled { get; set; }

    [DefaultValue("local")]
    [Description("The database that dashboards, charts and searches read past values from. local is this bridge's own recording, and the only one with min, max, average and p90. Switching does not move existing history.")]
    [AllowedValues("local", "prometheus", "emoncms", "homeassistant")]
    [SettingGroup("Reading")]
    public string Provider { get; set; } = "local";

    [Description("Address of the Prometheus server that scrapes this bridge, e.g. http://prometheus:9090. Not this bridge's own /metrics address.")]
    [VisibleWhen(nameof(Provider), "prometheus")]
    [SettingGroup("Reading")]
    public string? PrometheusUrl { get; set; }

    [DefaultValue(false)]
    [Description("For nodes this bridge has no live reading for, show the Provider's current value, checked once a minute. Leave off if this bridge also sends those readings there, or the last value repeats after a source stops.")]
    [Display(Name = "Fill Missing Live Readings")]
    [VisibleWhen(nameof(Provider), "prometheus", "emoncms", "homeassistant")]
    [SettingGroup("Reading")]
    public bool ValueFallback { get; set; }

    [DefaultValue(true)]
    [Display(Name = "Use Local Recording")]
    [Description("Save every reading to this bridge's own disk, so history works without another database. It keeps recording while Provider is set to something else. Turning it off keeps what is already saved but adds nothing new.")]
    [FeatureToggle]
    [SettingGroup("Local storage")]
    public bool LocalEnabled { get; set; } = true;

    [Display(Name = "Local history directory")]
    [Description("Folder the recording is saved in. Empty uses RPDU2MQTT_HISTORY_DIRECTORY, or a history folder beside the program. In a container this must be on a mounted volume, or all history is lost when the container is replaced.")]
    [DefaultValue("")]
    [SettingGroup("Local storage")]
    public string LocalPath { get; set; } = "";

    /// <summary>The fewest days each set may be kept: enough for the next one to be built from it, or for a few of its own.</summary>
    public const int LeastRaw = 2, LeastMinute = 7, LeastHour = 31, LeastDay = 62, LeastWeek = 31, LeastMonth = 366, LeastYear = 731;

    [DefaultValue(7)]
    [Range(LeastRaw, 3650)]
    [Description("Days to keep every reading. Older than this, one reading a minute is left.")]
    [Display(Name = "Raw retention (days)")]
    [SettingGroup("Retention")]
    public int LocalRawKeepDays { get; set; } = 7;

    [DefaultValue(90)]
    [Range(LeastMinute, 3650)]
    [Description("Days to keep one reading a minute. Older than this, one reading an hour is left.")]
    [Display(Name = "Minutely retention (days)")]
    [SettingGroup("Retention")]
    public int LocalMinuteKeepDays { get; set; } = 90;

    [DefaultValue(730)]
    [Range(LeastHour, 36500)]
    [Description("Days to keep one reading an hour. Older than this, only daily figures are left.")]
    [Display(Name = "Hourly retention (days)")]
    [SettingGroup("Retention")]
    public int LocalHourKeepDays { get; set; } = 730;

    [DefaultValue(36500)]
    [Range(LeastDay, 36500)]
    [Description("Days to keep daily min, max, average, p90 and energy totals. Month and year charts are drawn from these.")]
    [Display(Name = "Daily retention (days)")]
    [SettingGroup("Retention")]
    public int LocalDayKeepDays { get; set; } = 36500;

    [DefaultValue(36500)]
    [Range(LeastWeek, 36500)]
    [Description("Days to keep weekly min, max, average, p90 and energy totals.")]
    [Display(Name = "Weekly retention (days)")]
    [SettingGroup("Retention")]
    public int LocalWeekKeepDays { get; set; } = 36500;

    [DefaultValue(36500)]
    [Range(LeastMonth, 36500)]
    [Description("Days to keep monthly min, max, average, p90 and energy totals.")]
    [Display(Name = "Monthly retention (days)")]
    [SettingGroup("Retention")]
    public int LocalMonthKeepDays { get; set; } = 36500;

    [DefaultValue(36500)]
    [Range(LeastYear, 36500)]
    [Description("Days to keep yearly min, max, average, p90 and energy totals.")]
    [Display(Name = "Yearly retention (days)")]
    [SettingGroup("Retention")]
    public int LocalYearKeepDays { get; set; } = 36500;

    [DefaultValue(true)]
    [Description("Keep one reading an hour. Turning this off deletes them; anything older than the minute readings then has daily figures only.")]
    [Display(Name = "Hourly readings")]
    [SettingGroup("Summaries")]
    public bool LocalHourReadings { get; set; } = true;

    [DefaultValue(true)]
    [Description("Keep daily min, max, average, p90 and energy totals. Turning this off deletes them; days older than the hourly readings are lost and long charts load more slowly.")]
    [Display(Name = "Daily summaries")]
    [SettingGroup("Summaries")]
    public bool LocalDaySummaries { get; set; } = true;

    [DefaultValue(true)]
    [Description("Keep weekly totals ready-made. Turning this off deletes them; weekly charts are then added up from days each time.")]
    [Display(Name = "Weekly summaries")]
    [SettingGroup("Summaries")]
    public bool LocalWeekSummaries { get; set; } = true;

    [DefaultValue(true)]
    [Description("Keep monthly totals ready-made. Turning this off deletes them; monthly charts are then added up from days each time.")]
    [Display(Name = "Monthly summaries")]
    [SettingGroup("Summaries")]
    public bool LocalMonthSummaries { get; set; } = true;

    [DefaultValue(true)]
    [Description("Keep yearly totals ready-made. Turning this off deletes them; yearly charts are then added up from months each time.")]
    [Display(Name = "Yearly summaries")]
    [SettingGroup("Summaries")]
    public bool LocalYearSummaries { get; set; } = true;

    [DefaultValue(30)]
    [Range(1, 600)]
    [Description("When you open a past moment, how many seconds away from it a stored reading may be. Raise it if past moments come up empty because readings are stored less often than this. Not used by prometheus.")]
    [SettingGroup("Reading")]
    [Display(Name = "Tolerance (seconds)")]
    public int ToleranceSeconds { get; set; } = 30;
}
