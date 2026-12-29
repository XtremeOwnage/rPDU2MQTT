using System.ComponentModel;
using System.ComponentModel.DataAnnotations;
using System.Text.Json;
using rPDU2MQTT.Classes;
using rPDU2MQTT.Core.Integrations;
using rPDU2MQTT.Models.Config;

namespace rPDU2MQTT.Plugin.Kiosk;

public sealed class KioskSettings
{
    public const string PluginId = "kiosk";

    // Null until the views are first edited.
    [Description("The kiosk pages, in the order they are listed. The first one that is on opens at /kiosk.")]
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
    [Description("The end of the view's address, /kiosk/{id}. Changing it breaks displays and bookmarks that use the old one.")]
    public string Id { get; set; } = "";

    [Description("The title in the view's header.")]
    public string? Name { get; set; }

    [Choices(typeof(KioskViewType))]
    [DefaultValue("overview")]
    [Description("What the view draws.")]
    public string Type { get; set; } = "overview";

    [DefaultValue(true)]
    [Description("Turn off to close the address and keep the settings.")]
    public bool Enabled { get; set; } = true;

    [DefaultValue(true)]
    [Description("Off lets anyone who can reach the GUI open this view, read-only.")]
    public bool RequireSignIn { get; set; } = true;

    [Choices(typeof(KioskTheme))]
    [Description("Blank follows the display's own setting. ?theme= in the address replaces it.")]
    public string? Theme { get; set; }

    [DefaultValue(true)]
    [Description("The bar with the title, alerts and clock.")]
    public bool Header { get; set; } = true;

    [Choices(typeof(KioskMetric))]
    [DefaultValue("realpower")]
    [Description("What the diagram measures.")]
    public string Metric { get; set; } = "realpower";

    [Description("Draw only this node and what it feeds. Blank draws everything.")]
    public string? Node { get; set; }

    [DefaultValue(true)]
    [Description("Leave out nodes at 0, unless something they feed is not.")]
    public bool HideEmpty { get; set; } = true;

    [Description("Leave out nodes with no reading, unless something they feed has one.")]
    public bool HideNoData { get; set; }

    [Description("Leave out nodes below this percent of the total. 0 shows all.")]
    public double HideSmall { get; set; }

    [Description("Leave out the smallest nodes, up to 5% of the total, only when the text would not fit at its set size. Replaces Hide Small.")]
    public bool HideAdaptive { get; set; }

    [DefaultValue(true)]
    [Description("Show the part of a node's power that nothing below it accounts for.")]
    public bool Unmeasured { get; set; } = true;

    [DefaultValue(true)]
    [Description("Move the flow along the lines. Turn off for a slow display.")]
    public bool Animate { get; set; } = true;

    [Choices(typeof(KioskRouting))]
    [DefaultValue("curved")]
    [Description("How a Sankey's ribbons are drawn.")]
    public string Routing { get; set; } = "curved";

    [Description("Groups to draw as their members instead of one node.")]
    public List<string> Expand { get; set; } = [];

    [Description("Draw every group as its members, including groups added later.")]
    public bool ExpandAll { get; set; }

    [Choices(typeof(KioskDirection))]
    [DefaultValue("auto")]
    [Description("Which way a Map runs.")]
    public string Direction { get; set; } = "auto";

    [DefaultValue(140)]
    [Description("In percent, from 50 to 300. Raise it for a display read from across the room.")]
    public int TextSize { get; set; } = 140;

    [DefaultValue(true)]
    [Description("Draw where the power comes from. Sunburst and Treemap only.")]
    public bool Sources { get; set; } = true;

    [DefaultValue(true)]
    [Description("Draw where the power goes. Sunburst and Treemap only.")]
    public bool Destinations { get; set; } = true;

    [Choices(typeof(KioskReading))]
    [DefaultValue("power")]
    [Description("What each solar panel shows.")]
    public string Reading { get; set; } = "power";

    [Description("The floor to draw, by ID. Blank is the first floor.")]
    public string? Floor { get; set; }

    [Choices(typeof(KioskPeriod))]
    [DefaultValue("now")]
    [Description("What the floor plan is shaded by.")]
    public string Period { get; set; } = "now";

    [Description("Draw the cable runs.")]
    public bool Wiring { get; set; }

    [Description("Write each room's dimensions on the plan.")]
    public bool Sizes { get; set; }

    [DefaultValue(true)]
    [Description("Draw outdoor areas. Off enlarges the rooms to fill the display.")]
    public bool Outdoor { get; set; } = true;

    [ItemAllowedValues(typeof(KioskItem))]
    [Description("Kinds of item to leave off the floor plan.")]
    public List<string> HideItems { get; set; } = [];

    internal bool IsFlow => Type is "sankey" or "sunburst" or "treemap" or "map";
}
