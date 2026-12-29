using rPDU2MQTT.Classes;
using rPDU2MQTT.Core.Integrations;
using rPDU2MQTT.Plugin.Kiosk;
using rPDU2MQTT.Services.Gui;
using Xunit;

namespace rPDU2MQTT.Tests.Plugins.Kiosk;

public class KioskPluginTests
{
    private static readonly KioskPlugin Plugin = new();

    private static Config With(params object[] views) => ConfigSchema.FromJson(
        System.Text.Json.JsonSerializer.Serialize(new { Plugins = new { kiosk = new { Views = views } } }));

    private static bool Open(Config cfg, string method, string path, string? query = null)
    {
        var args = (query ?? "").Split('&', StringSplitOptions.RemoveEmptyEntries).Select(q => q.Split('=')).ToDictionary(q => q[0], q => q[1]);
        return Plugin.OpenWithoutSignIn(cfg, new PageRequest(method, path, args.GetValueOrDefault));
    }

    [Fact]
    public void EveryTypeHasAView_UntilTheViewsAreEdited()
    {
        var views = KioskSettings.ViewsOf(new Config());
        Assert.Equal(["overview", "sankey", "sunburst", "treemap", "map", "solar", "floor-plan"], views.Select(v => v.Type));
        Assert.All(views, v => Assert.True(v.Enabled));
        Assert.Equal("overview", KioskSettings.Find(new Config(), null)?.Id);
        Assert.Equal("map", KioskSettings.Find(new Config(), "MAP")?.Id);
        Assert.Null(KioskSettings.Find(new Config(), "nowhere"));
    }

    [Fact]
    public void ConfiguredViewsReplaceTheBuiltInOnes()
    {
        var cfg = With(new { Id = "off", Type = "map", Enabled = false }, new { Id = "2", Name = "2", Type = "floor-plan", Floor = "1", Wiring = "true" });
        var first = KioskSettings.Find(cfg, null)!;
        Assert.Equal("2", first.Id);
        Assert.Equal("1", first.Floor);
        Assert.True(first.Wiring);
        Assert.True(first.RequireSignIn);
        Assert.Null(KioskSettings.Find(cfg, "off"));
    }

    [Fact]
    public void KioskAuthOff_OpensOnlyTheBuiltInOverview()
    {
        var cfg = new Config();
        Assert.False(Open(cfg, "GET", "/kiosk"));
        cfg.Gui.KioskAuth = false;
        Assert.True(Open(cfg, "GET", "/kiosk"));
        Assert.True(Open(cfg, "GET", "/kiosk/overview"));
        Assert.False(Open(cfg, "GET", "/kiosk/map"));
        Assert.False(Open(cfg, "GET", "/api/integrations/kiosk/view", "id=map"));
    }

    [Theory]
    [InlineData("overview", "GET", "/kiosk", null, true)]
    [InlineData("overview", "GET", "/kiosk/", null, true)]
    [InlineData("overview", "GET", "/kiosk/v", null, true)]
    [InlineData("overview", "GET", "/kiosk/other", null, false)]
    [InlineData("overview", "GET", "/app.js", null, true)]
    [InlineData("overview", "GET", "/api/status", null, true)]
    [InlineData("overview", "GET", "/api/integrations/kiosk/pages/kiosk.js", null, true)]
    [InlineData("overview", "GET", "/api/integrations/kiosk/view", "id=v", true)]
    [InlineData("overview", "GET", "/api/integrations/kiosk/views", null, false)]
    [InlineData("overview", "GET", "/api/flow/series", null, true)]
    [InlineData("overview", "POST", "/api/flow/live", null, true)]
    [InlineData("overview", "GET", "/api/events", "topics=flow:realpower,status", true)]
    [InlineData("overview", "GET", "/api/events", "topics=flow:realpower,logs", false)]
    [InlineData("overview", "GET", "/api/integrations/tigo/optimizers", null, false)]
    [InlineData("overview", "GET", "/", null, false)]
    [InlineData("overview", "GET", "/api/config", null, false)]
    [InlineData("overview", "POST", "/api/config", null, false)]
    [InlineData("map", "GET", "/api/flow/devices", null, true)]
    [InlineData("map", "POST", "/api/flow/live", null, false)]
    [InlineData("solar", "GET", "/api/integrations/tigo/pages/solar-array.js", null, true)]
    [InlineData("solar", "GET", "/api/integrations/tigo/optimizers", null, true)]
    [InlineData("solar", "POST", "/api/integrations/tigo/optimizers", null, false)]
    [InlineData("solar", "GET", "/api/events", "topics=flow:realpower", false)]
    [InlineData("floor-plan", "GET", "/api/integrations/locations/totals", null, true)]
    [InlineData("floor-plan", "GET", "/api/plans/images/abc", null, true)]
    [InlineData("floor-plan", "DELETE", "/api/plans/images/abc", null, false)]
    [InlineData("floor-plan", "GET", "/api/plans/storage", null, false)]
    public void SignedOut_OnlyWhatTheOpenViewReads(string type, string method, string path, string? query, bool open)
        => Assert.Equal(open, Open(With(new { Id = "v", Type = type, RequireSignIn = false }, new { Id = "other", Type = "map" }), method, path, query));

    [Fact]
    public void NothingIsOpen_WhenEveryViewNeedsSignIn()
        => Assert.False(Open(With(new { Id = "v", Type = "overview" }), "GET", "/api/status"));

    [Fact]
    public void AViewCarriesOnlyTheSettingsItDraws()
    {
        var cfg = ConfigSchema.FromJson("""
            {"Gui":{"Password":"hunter2","EnergyPrice":0.2},"Mqtt":{"Connection":{"Host":"broker"}},
             "EnergyFlow":{"Nodes":[{"Id":"a1","Kind":"solar","Sources":[{"Type":"tigo","Metric":"realpower","Settings":{"Optimizer":"X"}},{"Type":"mqtt","Topic":"secret/topic"}]}]},
             "Plugins":{"tigo":{"PanelTypes":[{"Id":"t"}],"Connections":[{"Id":"c","Host":"10.9.9.9"}]},"locations":{"Sites":[]}}}
            """);
        string Data(string type) => KioskPlugin.DataFor(cfg, new KioskView { Id = "v", Type = type }).ToJsonString();

        Assert.Equal("{}", Data("overview"));
        foreach (var type in (string[])["map", "solar", "floor-plan"])
        {
            var data = Data(type);
            Assert.Contains("\"a1\"", data);
            foreach (var leak in (string[])["hunter2", "broker", "secret/topic", "10.9.9.9"]) Assert.DoesNotContain(leak, data);
        }
        Assert.Contains("Optimizer", Data("solar"));
        Assert.DoesNotContain("Optimizer", Data("map"));
    }
}
