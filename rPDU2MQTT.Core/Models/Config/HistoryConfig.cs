using System.ComponentModel;
using System.ComponentModel.DataAnnotations;

namespace rPDU2MQTT.Models.Config;

/// <summary>
/// Where the Flow and Energy pages read past values from (#372).
///
/// <para>
/// The bridge keeps no history of its own — it holds the latest reading and the running totals. Anything
/// older already lives in whatever the readings were exported to, so history is a read against that rather
/// than a second copy here.
/// </para>
/// </summary>
public class HistoryConfig
{
    /// <summary>
    /// Use the history backend as a last-resort live source: a node nothing currently reports takes the
    /// most recent value stored about it.
    ///
    /// <para>
    /// Off by default, and deliberately so. A value read back from storage is older than one from an
    /// ingest, and for a node whose publisher has genuinely stopped it turns "no data" — which is the
    /// truth — into a figure that looks current. Worth having when the thing measuring a node writes to
    /// EmonCMS or Prometheus directly and this bridge only reads; wrong the rest of the time.
    /// </para>
    /// </summary>
    [DefaultValue(false)]
    [Description("Use the latest stored value for a node that has no live reading. The value can be out of date.")]
    [SettingGroup("Reading")]
    public bool ValueFallback { get; set; }

    [DefaultValue(false)]
    [Description("Let the Flow and Energy pages show a past moment, read from Prometheus or EmonCMS.")]
    [FeatureToggle]
    public bool Enabled { get; set; }

    [DefaultValue("local")]
    [Description("Where dashboards, charts and searches load past readings from. This does not change where readings are recorded. local: the bridge's own recording. prometheus: a Prometheus server. emoncms: feeds in EmonCMS. homeassistant: Home Assistant's history.")]
    [AllowedValues("local", "prometheus", "emoncms", "homeassistant")]
    [SettingGroup("Reading")]
    public string Provider { get; set; } = "local";

    /// <summary>
    /// Base URL of the Prometheus that scrapes this bridge — the server, not the exporter here.
    /// </summary>
    [Description("Prometheus base URL to query, e.g. http://prometheus:9090 . This is the server that scrapes this bridge, not the /metrics endpoint it exposes.")]
    [VisibleWhen(nameof(Provider), "prometheus")]
    [SettingGroup("Reading")]
    public string? PrometheusUrl { get; set; }

    [DefaultValue(true)]
    [Display(Name = "Use Local Recording")]
    [Description("Record every reading to the local history directory. This works alongside any Provider. When off, nothing new is recorded and the Retention section is not available.")]
    [FeatureToggle]
    [SettingGroup("Local storage")]
    public bool LocalEnabled { get; set; } = true;

    [Display(Name = "Local history directory")]
    [Description("Directory the local recording is written to. When empty, RPDU2MQTT_HISTORY_DIRECTORY is used, or a folder beside the program if that is not set. In a container, use a mounted volume so history survives a restart.")]
    [DefaultValue("")]
    [SettingGroup("Local storage")]
    public string LocalPath { get; set; } = "";

    /// <summary>The fewest days each set may be kept: enough for the next one to be built from it, or for a few of its own.</summary>
    public const int LeastRaw = 2, LeastMinute = 7, LeastHour = 31, LeastDay = 62, LeastWeek = 31, LeastMonth = 366, LeastYear = 731;

    [DefaultValue(7)]
    [Range(LeastRaw, 3650)]
    [Description("How many days of readings are kept at the rate they arrive. Older ones are still there a minute at a time.")]
    [Display(Name = "Raw retention (days)")]
    [SettingGroup("Retention")]
    public int LocalRawKeepDays { get; set; } = 7;

    [DefaultValue(90)]
    [Range(LeastMinute, 3650)]
    [Description("How many days are kept a minute at a time.")]
    [Display(Name = "Minutely retention (days)")]
    [SettingGroup("Retention")]
    public int LocalMinuteKeepDays { get; set; } = 90;

    [DefaultValue(730)]
    [Range(LeastHour, 36500)]
    [Description("How many days are kept an hour at a time. Two years of hourly readings for two hundred series is about 3 MB.")]
    [Display(Name = "Hourly retention (days)")]
    [SettingGroup("Retention")]
    public int LocalHourKeepDays { get; set; } = 730;

    [DefaultValue(36500)]
    [Range(LeastDay, 36500)]
    [Description("How many days are kept a day at a time — the resolution a month or a year of history is drawn from. A century of them for two hundred series is about 60 MB, so there is little reason to drop any.")]
    [Display(Name = "Daily retention (days)")]
    [SettingGroup("Retention")]
    public int LocalDayKeepDays { get; set; } = 36500;

    [DefaultValue(36500)]
    [Range(LeastWeek, 36500)]
    [Description("How many days weekly summaries are kept.")]
    [Display(Name = "Weekly retention (days)")]
    [SettingGroup("Retention")]
    public int LocalWeekKeepDays { get; set; } = 36500;

    [DefaultValue(36500)]
    [Range(LeastMonth, 36500)]
    [Description("How many days monthly summaries are kept.")]
    [Display(Name = "Monthly retention (days)")]
    [SettingGroup("Retention")]
    public int LocalMonthKeepDays { get; set; } = 36500;

    [DefaultValue(36500)]
    [Range(LeastYear, 36500)]
    [Description("How many days yearly summaries are kept.")]
    [Display(Name = "Yearly retention (days)")]
    [SettingGroup("Retention")]
    public int LocalYearKeepDays { get; set; } = 36500;

    [DefaultValue(true)]
    [Description("Store a reading an hour. Off deletes them, and with them any detail older than the minute readings.")]
    [Display(Name = "Hourly readings")]
    [SettingGroup("Summaries")]
    public bool LocalHourReadings { get; set; } = true;

    [DefaultValue(true)]
    [Description("Store daily figures. Off deletes them; pages work days out from the readings still kept, so older days are lost.")]
    [Display(Name = "Daily summaries")]
    [SettingGroup("Summaries")]
    public bool LocalDaySummaries { get; set; } = true;

    [DefaultValue(true)]
    [Description("Store weekly summaries. Off deletes them; pages work them out from days instead.")]
    [Display(Name = "Weekly summaries")]
    [SettingGroup("Summaries")]
    public bool LocalWeekSummaries { get; set; } = true;

    [DefaultValue(true)]
    [Description("Store monthly summaries. Off deletes them; pages work them out from days instead.")]
    [Display(Name = "Monthly summaries")]
    [SettingGroup("Summaries")]
    public bool LocalMonthSummaries { get; set; } = true;

    [DefaultValue(true)]
    [Description("Store yearly summaries. Off deletes them; pages work them out from shorter summaries instead.")]
    [Display(Name = "Yearly summaries")]
    [SettingGroup("Summaries")]
    public bool LocalYearSummaries { get; set; } = true;

    [DefaultValue(30)]
    [Range(1, 600)]
    [Description("How far either side of the requested moment to look for a sample, in seconds. A scrape or feed interval longer than this returns nothing rather than a value from a different time.")]
    [SettingGroup("Reading")]
    public int ToleranceSeconds { get; set; } = 30;
}
