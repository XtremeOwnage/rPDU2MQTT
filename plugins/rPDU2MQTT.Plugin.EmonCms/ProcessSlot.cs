namespace rPDU2MQTT.Plugin.EmonCms;

/// <summary>EmonCMS process keys for generated processlists, written as <c>key:feedid</c>.</summary>
public static class ProcessSlot
{
    /// <summary>Log to feed (1): feed-id arg; writes the value as given, passes it on unchanged.</summary>
    public const string LogToFeed = "process__log_to_feed";

    /// <summary>kWh to kWh/d (23): feed-id arg; reads cumulative kWh, writes the day's total, passes the input on; needs Redis.</summary>
    public const string KwhToKwhd = "process__kwh_to_kwhd";

    /// <summary>Source Feed (53): feed-id arg; yields that feed's latest value, as a virtual feed's first step.</summary>
    public const string SourceFeed = "process__source_feed_data_time";

    /// <summary>Power to kWh (4): feed-id arg; reads watts, writes cumulative kWh, passes the watts on unchanged.</summary>
    public const string PowerToKwh = "process__power_to_kwh";

    /// <summary>Power to kWh/d (5): feed-id arg; reads watts, writes the day's kWh, passes the watts on unchanged.</summary>
    public const string PowerToKwhd = "process__power_to_kwhd";

    /// <summary>kWh Accumulator (no id_num): feed-id arg; reads cumulative kWh, adds positive deltas to the feed's own total ignoring resets, passes that total on; needs Redis.</summary>
    public const string KwhAccumulator = "process__kwh_accumulator";

    /// <summary>kWh to Power (21): feed-id arg; reads cumulative kWh, writes watts, passes the watts on, so it is ordered last; needs Redis.</summary>
    public const string KwhToPower = "process__kwh_to_power";

    /// <summary>x input (6): input-id arg; multiplies by that input.</summary>
    public const string TimesInput = "process__times_input";

    /// <summary>/ input (12): input-id arg; divides by that input.</summary>
    public const string DivideInput = "process__divide_input";

    private static readonly Dictionary<string, string> ByIdNum = new()
    {
        ["1"] = LogToFeed, ["4"] = PowerToKwh, ["5"] = PowerToKwhd, ["6"] = TimesInput,
        ["12"] = DivideInput, ["21"] = KwhToPower, ["23"] = KwhToKwhd, ["53"] = SourceFeed,
    };

    /// <summary>A processlist with EmonCMS's numeric ids replaced by process keys, as stored lists come back numbered.</summary>
    public static string Normalize(string? processList)
        => string.Join(",", (processList ?? string.Empty)
            .Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries)
            .Select(step => step.Split(':') is var parts && ByIdNum.TryGetValue(parts[0], out var key)
                ? string.Join(":", [key, .. parts[1..]])
                : step));

    /// <summary>A <c>key:arg,…</c> processlist in the JSON form EmonCMS 12 accepts: [{"fn":key,"args":[…]}].</summary>
    public static string ToJson(string processList)
        => System.Text.Json.JsonSerializer.Serialize(
            processList.Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries)
                .Select(step => step.Split(':'))
                .Select(parts => new
                {
                    fn = parts[0],
                    args = parts[1..].Select(a => long.TryParse(a, out var n) ? (object)n : a).ToArray(),
                }));

    public static string Label(string process) => process switch
    {
        LogToFeed => "Log to feed",
        KwhToKwhd => "kWh to kWh/d",
        SourceFeed => "Source feed",
        PowerToKwh => "Power to kWh",
        PowerToKwhd => "Power to kWh/d",
        KwhAccumulator => "kWh Accumulator",
        KwhToPower => "kWh to Power",
        TimesInput => "x input",
        DivideInput => "/ input",
        _ => process,
    };
}
