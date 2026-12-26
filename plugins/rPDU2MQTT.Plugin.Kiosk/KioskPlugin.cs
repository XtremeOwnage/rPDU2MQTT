using System.Text.Json;
using System.Text.Json.Nodes;
using rPDU2MQTT.Classes;
using rPDU2MQTT.Core.Integrations;
using rPDU2MQTT.Services.Gui;

namespace rPDU2MQTT.Plugin.Kiosk;

/// <summary>Full-screen, read-only views for wall displays, at /kiosk.</summary>
public sealed class KioskPlugin : IIntegration, IConfigurablePlugin, IFullPageProvider, IIntegrationApi, IStatusProvider
{
    public string Id => KioskSettings.PluginId;
    public string DisplayName => "Kiosk";
    public IntegrationGroup Group => IntegrationGroup.Integrations;

    public FullPage FullPage { get; } = new("/kiosk", "kiosk");
    public IReadOnlyList<GuiPage> Pages { get; } = [new("kiosk-views", "Kiosk", "System", "▣", "Plugins.kiosk")];
    public string? PageAsset(string file) => GuiPageAssets.Read(typeof(KioskPlugin).Assembly, file);
    public IReadOnlyList<string> PageSettings { get; } = ["Views"];

    public Type ConfigType => typeof(KioskSettings);
    public void ApplyConfig(object settings) { }

    public bool Enabled(Config cfg) => true;

    public IntegrationHealth Status(Config cfg)
    {
        var on = KioskSettings.ViewsOf(cfg).Count(v => v.Enabled);
        return new(HealthLevel.Good, "Available", on == 1 ? "1 view" : $"{on} views");
    }

    public IReadOnlyList<IntegrationAction> Actions =>
    [
        new("views", "Views", "Every kiosk view.", ActionEffect.Read,
            (ctx, _) => Task.FromResult<object?>(new { ok = true, views = Named(KioskSettings.ViewsOf(ctx.Config)) }), Listed: false),
        new("view", "View", "One view and the configuration it draws from.", ActionEffect.Read,
            (ctx, _) => Task.FromResult<object?>(KioskSettings.Find(ctx.Config, ctx.Arg("id")) is { } v
                ? new { ok = true, view = Named(v), data = (object?)DataFor(ctx.Config, v, ctx.Plugins) }
                : new { ok = false, message = "There is no kiosk view at this address." }), Listed: false),
    ];

    /// <summary>With the names the configuration uses.</summary>
    private static JsonNode? Named(object value) => JsonSerializer.SerializeToNode(value, value.GetType(), ConfigSchema.ConfigJsonOptions);

    /// <summary>The parts of the configuration a view's page reads.</summary>
    internal static JsonObject DataFor(Config cfg, KioskView view, PluginSchemaSections? plugins = null)
    {
        var data = new JsonObject();
        if (view.Type == "overview") return data;
        var all = JsonNode.Parse(ConfigSchema.ToViewerJson(cfg, plugins))!.AsObject();

        var gui = new JsonObject();
        foreach (var key in (string[])["EnergyPrice", "Currency", "DistanceUnits", "TemperatureUnits"])
            if (all["Gui"]?[key] is { } v) gui[key] = v.DeepClone();
        data["Gui"] = gui;

        var flow = all["EnergyFlow"]?.DeepClone() as JsonObject ?? [];
        var kept = new JsonObject();
        foreach (var key in (string[])["Nodes", "Links", "Groups", "Panels"])
            if (key != "Panels" || view.Type == "floor-plan")
                if (flow[key] is { } v) kept[key] = v.DeepClone();
        foreach (var node in (kept["Nodes"] as JsonArray ?? []).OfType<JsonObject>())
        {
            node.Remove("Mqtt");
            var sources = (node["Sources"] as JsonArray ?? [])
                .Where(x => view.Type == "solar" && string.Equals(x?["Type"]?.ToString(), "tigo", StringComparison.OrdinalIgnoreCase))
                .Select(x => x!.DeepClone()).ToArray();
            node["Sources"] = new JsonArray(sources);
        }
        data["EnergyFlow"] = kept;

        var plugin = view.Type switch { "solar" => "tigo", "floor-plan" => "locations", _ => null };
        if (plugin is not null && all["Plugins"]?[plugin] is JsonObject settings)
        {
            var own = new JsonObject();
            foreach (var (key, value) in settings)
                if (key is not ("Connections" or "HomeAssistant")) own[key] = value?.DeepClone();
            data["Plugins"] = new JsonObject { [plugin] = own };
        }
        return data;
    }

    private static readonly string[] Shell =
        ["/styles.css", "/app.js", "/api/status", "/api/status/board", "/api/integrations/kiosk/pages/kiosk.js", "/api/integrations/kiosk/pages/kiosk.css"];
    private static readonly string[] OverviewGets = ["/api/flow", "/api/flow/series"];
    private static readonly string[] FlowGets = ["/api/flow", "/api/flow/devices", "/api/flow/readings"];
    private static readonly string[] SolarGets =
        ["/api/integrations/tigo/pages/solar-array.js", "/api/integrations/tigo/pages/solar-array.css", "/api/integrations/tigo/optimizers"];
    private static readonly string[] FloorGets =
        ["/api/integrations/locations/pages/floor-plans.js", "/api/integrations/locations/pages/floor-plans.css", "/api/integrations/locations/totals"];

    public bool OpenWithoutSignIn(Config cfg, PageRequest request)
    {
        var path = request.Path.TrimEnd('/').ToLowerInvariant();
        var open = KioskSettings.ViewsOf(cfg).Where(v => v.Enabled && !v.RequireSignIn).ToList();
        if (open.Count == 0) return false;

        if (string.Equals(request.Method, "POST", StringComparison.OrdinalIgnoreCase))
            return path == "/api/flow/live" && open.Any(v => v.Type is "overview" or "solar");
        if (!string.Equals(request.Method, "GET", StringComparison.OrdinalIgnoreCase) && !string.Equals(request.Method, "HEAD", StringComparison.OrdinalIgnoreCase))
            return false;

        bool IsOpen(string? id) => KioskSettings.Find(cfg, id) is { RequireSignIn: false };
        if (path == "/kiosk") return IsOpen(null);
        if (path.StartsWith("/kiosk/", StringComparison.Ordinal)) return IsOpen(path["/kiosk/".Length..]);
        if (path == "/api/integrations/kiosk/view") return IsOpen(request.Query("id"));
        if (Shell.Contains(path)) return true;
        if (path == "/api/events")
            return (request.Query("topics") ?? "").Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries)
                .All(t => t == "status" || (t.StartsWith("flow:", StringComparison.Ordinal) && open.Any(v => v.IsFlow || v.Type == "overview")));

        return open.Any(v => v.Type switch
        {
            "overview" => OverviewGets.Contains(path),
            "solar" => SolarGets.Contains(path),
            "floor-plan" => FloorGets.Contains(path) || path.StartsWith("/api/plans/images/", StringComparison.Ordinal),
            _ => v.IsFlow && FlowGets.Contains(path),
        });
    }
}
