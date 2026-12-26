using System.Text.Json;
using rPDU2MQTT.Classes;
using rPDU2MQTT.Core.Integrations;

namespace rPDU2MQTT.Plugin.Kiosk;

public sealed class KioskSettings
{
    public const string PluginId = "kiosk";

    /// <summary>Null until the views are first edited.</summary>
    public List<KioskView>? Views { get; set; }

    /// <summary>The configured views, or the built-in ones.</summary>
    public static IReadOnlyList<KioskView> ViewsOf(Config cfg)
    {
        KioskSettings? settings = null;
        if (cfg.Plugins is not null && cfg.Plugins.TryGetValue(PluginId, out var raw) && raw is not null)
        {
            try { settings = JsonSerializer.Deserialize<KioskSettings>(PluginConfigBinder.ToJson(raw)?.ToJsonString() ?? "{}", Read); }
            catch (JsonException) { return []; }
        }
        return settings?.Views is { } views ? views.Where(v => !string.IsNullOrWhiteSpace(v?.Id)).ToList() : BuiltIn(cfg);
    }

    /// <summary>The enabled view a URL names; a blank id is the first one.</summary>
    public static KioskView? Find(Config cfg, string? id)
    {
        var on = ViewsOf(cfg).Where(v => v.Enabled);
        return string.IsNullOrWhiteSpace(id) ? on.FirstOrDefault() : on.FirstOrDefault(v => string.Equals(v.Id, id.Trim(), StringComparison.OrdinalIgnoreCase));
    }

    public static List<KioskView> BuiltIn(Config cfg) =>
    [
        new() { Id = "overview", Name = "Overview", Type = "overview", RequireSignIn = cfg.Gui.KioskAuth },
        new() { Id = "sankey", Name = "Sankey", Type = "sankey" },
        new() { Id = "sunburst", Name = "Sunburst", Type = "sunburst" },
        new() { Id = "treemap", Name = "Treemap", Type = "treemap" },
        new() { Id = "map", Name = "Map", Type = "map" },
        new() { Id = "solar", Name = "Solar Array", Type = "solar" },
        new() { Id = "floor-plan", Name = "Floor Plan", Type = "floor-plan" },
    ];

    private static readonly JsonSerializerOptions Read = new()
    {
        PropertyNameCaseInsensitive = true,
        NumberHandling = System.Text.Json.Serialization.JsonNumberHandling.AllowReadingFromString,
        Converters = { new LenientStringConverter() },
    };
}

/// <summary>One full-screen view, served at /kiosk/{Id}.</summary>
public sealed class KioskView
{
    public string Id { get; set; } = "";
    public string? Name { get; set; }
    /// <summary>overview, sankey, sunburst, treemap, map, solar or floor-plan.</summary>
    public string Type { get; set; } = "overview";
    public bool Enabled { get; set; } = true;
    public bool RequireSignIn { get; set; } = true;
    /// <summary>dark, light, or null to follow the display.</summary>
    public string? Theme { get; set; }
    /// <summary>The bar with the title, alerts and clock.</summary>
    public bool Header { get; set; } = true;

    // Sankey, sunburst, treemap and map.
    public string Metric { get; set; } = "realpower";
    /// <summary>Draw this node and what it feeds; null draws everything.</summary>
    public string? Node { get; set; }
    public bool HideEmpty { get; set; } = true;
    public bool HideNoData { get; set; }
    public double HideSmall { get; set; }
    /// <summary>Hide small nodes only while the view is too full for its text size.</summary>
    public bool HideAdaptive { get; set; }
    public bool Unmeasured { get; set; } = true;
    public bool Animate { get; set; } = true;
    public string Routing { get; set; } = "curved";
    /// <summary>Groups drawn expanded.</summary>
    public List<string> Expand { get; set; } = [];
    public bool ExpandAll { get; set; }
    /// <summary>Map: down, across, or auto for whichever is larger.</summary>
    public string Direction { get; set; } = "auto";
    /// <summary>Text size, in percent.</summary>
    public int TextSize { get; set; } = 140;

    // Treemap and sunburst.
    public bool Sources { get; set; } = true;
    public bool Destinations { get; set; } = true;

    /// <summary>Solar array: power, vin, iin, temp or dev.</summary>
    public string Reading { get; set; } = "power";

    // Floor plan.
    /// <summary>Null is the first floor.</summary>
    public string? Floor { get; set; }
    /// <summary>now, today, week or circuits.</summary>
    public string Period { get; set; } = "now";
    public bool Wiring { get; set; }
    public bool Sizes { get; set; }
    public bool Outdoor { get; set; } = true;
    /// <summary>Item types left out: outlets, lights, appliances, power or network.</summary>
    public List<string> HideItems { get; set; } = [];

    internal bool IsFlow => Type is "sankey" or "sunburst" or "treemap" or "map";
}
