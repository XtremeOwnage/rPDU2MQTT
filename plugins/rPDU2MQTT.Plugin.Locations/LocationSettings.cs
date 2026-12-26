using System.ComponentModel;
using System.Text.Json;

namespace rPDU2MQTT.Plugin.Locations;

/// <summary>Plugins.locations</summary>
public sealed class LocationSettings
{
    [Description("Where things are: sites, their floors, and the rooms and areas on each floor. Energy rolls up room → floor → site alongside the electrical hierarchy.")]
    public List<SiteConfig> Sites { get; set; } = new();

    [Description("Outlets, switches, fixtures, appliances, devices and network gear placed on the floor plans, each with its room and the circuit feeding it or the port it is cabled to.")]
    public List<PlacementConfig> Placements { get; set; } = new();

    [Description("Cable runs drawn on the floor plans: branch circuits, feeders, the utility service and network cables, each between placed items.")]
    public List<RunConfig> Runs { get; set; } = new();

    [Description("Locations for derived nodes (PDUs and outlets), which have no entry of their own. Matched by node id with '*' as a wildcard; the first match wins, and an exact id beats a pattern.")]
    public List<AutoLocationRule> AutoLocations { get; set; } = new();

    [Description("Temperature and humidity sensors that rooms and areas read from. Not energy nodes.")]
    public List<SensorConfig> Sensors { get; set; } = new();

    [Description("What publishing to Home Assistant changes.")]
    public HaSyncConfig HomeAssistant { get; set; } = new();

    public const string PluginId = "locations";

    public static LocationSettings Of(Config cfg)
    {
        if (cfg.Plugins is null || !cfg.Plugins.TryGetValue(PluginId, out var raw) || raw is null) return new();
        lock (Cache)
        {
            var json = PluginConfigBinder.ToJson(raw)?.ToJsonString() ?? "{}";
            if (Cache.TryGetValue(cfg, out var seen) && seen.Json == json) return seen.Settings;
            LocationSettings settings;
            try { settings = JsonSerializer.Deserialize<LocationSettings>(json, Read) ?? new(); }
            catch (JsonException) { settings = new(); }
            Cache.AddOrUpdate(cfg, new Seen(json, settings));
            return settings;
        }
    }

    private static readonly System.Runtime.CompilerServices.ConditionalWeakTable<Config, Seen> Cache = new();

    private sealed record Seen(string Json, LocationSettings Settings);

    private static readonly JsonSerializerOptions Read = new()
    {
        PropertyNameCaseInsensitive = true,
        NumberHandling = System.Text.Json.Serialization.JsonNumberHandling.AllowReadingFromString,
        Converters = { new LenientStringConverter() },
    };
}

public static class HaSyncMode
{
    public const string Create = "create";
    public const string Update = "update";
    public const string Off = "off";
    public const string UnsetOnly = "unset-only";
    public const string Fill = "fill";
    public const string Always = "always";
    public const string Manual = "manual";
    public const string OnChange = "on-change";
    public const string Interval = "interval";
}

/// <summary>Home Assistant sync modes.</summary>
public sealed class HaSyncConfig
{
    [AllowedValues(HaSyncMode.Create, HaSyncMode.Update, HaSyncMode.Off)]
    [DefaultValue(HaSyncMode.Create)]
    [Description("What happens to Home Assistant areas. create: add an area for each room without one. update: only change areas already linked or with the same name. off: leave areas alone.")]
    public string Areas { get; set; } = HaSyncMode.Create;

    [AllowedValues(HaSyncMode.Create, HaSyncMode.Update, HaSyncMode.Off)]
    [DefaultValue(HaSyncMode.Off)]
    [Description("The same choices for Home Assistant floors. Also sets which floor each area is on.")]
    public string Floors { get; set; } = HaSyncMode.Off;

    [AllowedValues(HaSyncMode.UnsetOnly, HaSyncMode.Off)]
    [DefaultValue(HaSyncMode.UnsetOnly)]
    [Description("unset-only: put this app's devices in their room's area, unless they already have one. off: leave devices where they are.")]
    public string DeviceAreas { get; set; } = HaSyncMode.UnsetOnly;

    [AllowedValues(HaSyncMode.Fill, HaSyncMode.Always, HaSyncMode.Off)]
    [DefaultValue(HaSyncMode.Off)]
    [Description("Give each area its room's temperature and humidity sensors. fill: only where Home Assistant has none. always: replace what is there. off: leave them alone.")]
    public string AreaSensors { get; set; } = HaSyncMode.Off;

    [AllowedValues(HaSyncMode.Manual, HaSyncMode.OnChange, HaSyncMode.Interval)]
    [DefaultValue(HaSyncMode.Manual)]
    [Description("manual: only when you press Publish. on-change: after each saved change. interval: repeatedly, every Interval Minutes.")]
    public string Schedule { get; set; } = HaSyncMode.Manual;

    [Range(5, 10080, ErrorMessage = "IntervalMinutes must be between 5 and 10080.")]
    [DefaultValue(60)]
    [Description("Used only when Schedule is interval. From 5 minutes to 7 days.")]
    public int IntervalMinutes { get; set; } = 60;

    internal static readonly HaSyncConfig Today = new();
}

public sealed class NodeLocation
{
    [ChoicesFrom("/api/integrations/locations/places")]
    [Description("The room, area, floor or site this node is in. Its own consumption counts toward that place.")]
    public string Location { get; set; } = "";
}

public sealed class PanelLocation
{
    [ChoicesFrom("/api/integrations/locations/places")]
    [Description("The room, area or floor the panel is mounted in.")]
    public string Location { get; set; } = "";
}

public sealed class BreakerRooms
{
    [ChoicesFrom("/api/integrations/locations/rooms")]
    [Description("The rooms and areas this breaker's circuit serves. A circuit serving several rooms lists each; its power then counts toward the smallest place holding all of them.")]
    public List<string> Rooms { get; set; } = new();
}
