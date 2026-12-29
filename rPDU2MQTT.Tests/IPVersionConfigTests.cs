using System.Text.Json.Nodes;
using rPDU2MQTT.Startup.ConfigSources;
using rPDU2MQTT.Core;
using rPDU2MQTT.Classes;
using rPDU2MQTT.Core.Integrations;
using rPDU2MQTT.Models.Config;
using rPDU2MQTT.Plugin.Eg4;
using rPDU2MQTT.Plugin.Kasa;
using rPDU2MQTT.Plugin.Tigo;
using rPDU2MQTT.Services.Gui;
using rPDU2MQTT.Startup;
using YamlDotNet.Serialization;
using Xunit;

namespace rPDU2MQTT.Tests;

public class IPVersionConfigTests
{
    private static readonly (string Id, string List, Type Settings)[] Plugins =
        [("eg4", "Inverters", typeof(Eg4Settings)), ("kasa", "Devices", typeof(KasaSettings)), ("tigo", "Connections", typeof(TigoSettings))];

    private static readonly PluginSchemaSections Sections = new([.. Plugins.Select(p => (p.Id, p.Id, p.Settings, (string?)null))], []);

    public static TheoryData<string, IPVersion> AppValues => new()
    {
        { "Auto", IPVersion.Auto }, { "auto", IPVersion.Auto }, { "AUTO", IPVersion.Auto },
        { "PreferIPv4", IPVersion.PreferIPv4 }, { "preferipv4", IPVersion.PreferIPv4 }, { "PREFERIPV4", IPVersion.PreferIPv4 },
        { "PreferIPv6", IPVersion.PreferIPv6 }, { "preferipv6", IPVersion.PreferIPv6 }, { "PreferIpV6", IPVersion.PreferIPv6 },
    };

    private static readonly (string Text, PluginIPVersion Value)[] PluginTexts =
    [
        ("Inherit", PluginIPVersion.Inherit), ("inherit", PluginIPVersion.Inherit),
        ("PreferIPv4", PluginIPVersion.PreferIPv4), ("preferipv4", PluginIPVersion.PreferIPv4),
        ("PreferIPv6", PluginIPVersion.PreferIPv6), ("PREFERIPV6", PluginIPVersion.PreferIPv6),
        ("", PluginIPVersion.Inherit), ("nonsense", PluginIPVersion.Inherit),
    ];

    public static TheoryData<string, string, PluginIPVersion> PluginValues
    {
        get
        {
            var data = new TheoryData<string, string, PluginIPVersion>();
            foreach (var p in Plugins) foreach (var (text, value) in PluginTexts) data.Add(p.Id, text, value);
            return data;
        }
    }

    public static TheoryData<string> PluginIds => new(Plugins.Select(p => p.Id));

    private static string Yaml(string plugin, string own, string key = "IPVersion", string app = "Auto") => $$"""
        Network: {IPVersion: {{app}}}
        Plugins:
          {{plugin}}:
            Enabled: true
            {{Plugins.Single(p => p.Id == plugin).List}}:
              - {Id: one, Host: 127.0.0.1, {{key}}: {{own}}}
        """;

    /// <summary>The setting as the plugin reads it, and whether it would try IPv6 first.</summary>
    private static (PluginIPVersion Own, bool IPv6First) Read(string plugin, Config cfg)
    {
        switch (plugin)
        {
            case "eg4": var i = Assert.Single(new Eg4Plugin().Current(cfg).Inverters); return (i.IPVersion, i.IPv6First);
            case "kasa": var d = Assert.Single(new KasaPlugin().Current(cfg).Devices); return (d.IPVersion, d.IPv6First);
            default: var c = Assert.Single(new TigoPlugin().Current(cfg).Connections); return (c.IPVersion, c.IPv6First);
        }
    }

    // --- Application setting ---

    [Theory, MemberData(nameof(AppValues))]
    public void AppSettingIsReadFromYaml(string text, IPVersion expected)
    {
        Assert.Equal(expected, YamlConfigLoader.DeserializeString($"Network:\n  IPVersion: {text}\n").Network.IPVersion);
        Assert.Equal(expected, YamlConfigLoader.DeserializeString($"network:\n  ipversion: {text}\n").Network.IPVersion);
    }

    [Theory, MemberData(nameof(AppValues))]
    public void AppSettingIsReadFromACustomResource(string text, IPVersion expected)
    {
        Assert.Equal(expected, ConfigSchema.FromJson($$$"""{"Network":{"IPVersion":"{{{text}}}"}}""").Network.IPVersion);
        Assert.Equal(expected, ConfigSchema.FromJson($$$"""{"network":{"ipversion":"{{{text}}}"}}""").Network.IPVersion);
    }

    [Theory, MemberData(nameof(AppValues))]
    public void AppSettingIsImported(string text, IPVersion expected)
        => Assert.Equal(expected, ConfigImport.Apply(new Config(), $"Network:\n  IPVersion: {text}\n", ConfigImportMode.Merge).Config.Network.IPVersion);

    [Theory]
    [InlineData("MQTT: {ParentTopic: x}")]
    [InlineData("Network: {}")]
    [InlineData("Network:\n  IPVersion:")]
    public void AMissingOrBlankAppSettingIsAuto(string yaml) => Assert.Equal(IPVersion.Auto, YamlConfigLoader.DeserializeString(yaml).Network.IPVersion);

    [Theory]
    [InlineData(IPVersion.Auto)]
    [InlineData(IPVersion.PreferIPv4)]
    [InlineData(IPVersion.PreferIPv6)]
    public void AppSettingSurvivesASave(IPVersion value)
    {
        var cfg = new Config();
        cfg.Network.IPVersion = value;
        Assert.Contains($"\"IPVersion\":\"{value}\"", ConfigSchema.ToJson(cfg));
        Assert.Equal(value, ConfigSchema.FromJson(ConfigSchema.ToJson(ConfigSchema.RedactSecrets(cfg))).Network.IPVersion);
        Assert.Equal(value, YamlConfigLoader.DeserializeString(ConfigSchema.ToYaml(cfg)).Network.IPVersion);
    }

    [Fact]
    public void TheCrdListsEveryAppValue()
    {
        object At(object node, params string[] path) => path.Aggregate(node, (n, k) => ((Dictionary<object, object>)n)[k]);
        var crd = new DeserializerBuilder().Build().Deserialize<Dictionary<object, object>>(CrdGenerator.ToYaml());
        var version = ((List<object>)At(crd, "spec", "versions"))[0];
        var field = At(version, "schema", "openAPIV3Schema", "properties", "spec", "properties", "Network", "properties", "IPVersion");
        Assert.Equal(Enum.GetNames<IPVersion>(), ((List<object>)At(field, "enum")).Cast<string>());
    }

    // --- Each plugin's setting ---

    [Theory, MemberData(nameof(PluginValues))]
    public void PluginSettingIsReadFromYaml(string plugin, string text, PluginIPVersion expected)
    {
        Assert.Equal(expected, Read(plugin, YamlConfigLoader.DeserializeString(Yaml(plugin, text))).Own);
        Assert.Equal(expected, Read(plugin, YamlConfigLoader.DeserializeString(Yaml(plugin, text, key: "ipversion"))).Own);
    }

    [Theory, MemberData(nameof(PluginValues))]
    public void PluginSettingIsReadFromACustomResource(string plugin, string text, PluginIPVersion expected)
    {
        var spec = ConfigSchema.ToJson(YamlConfigLoader.DeserializeString(Yaml(plugin, text)));
        Assert.Equal(expected, Read(plugin, ConfigSchema.FromJson(spec)).Own);
    }

    [Theory, MemberData(nameof(PluginValues))]
    public void TheGuiIsGivenAKnownPluginValue(string plugin, string text, PluginIPVersion expected)
    {
        var json = ConfigSchema.ToJson(YamlConfigLoader.DeserializeString(Yaml(plugin, text)), Sections);
        var shown = JsonNode.Parse(json)!["Plugins"]![plugin]![Plugins.Single(p => p.Id == plugin).List]![0]!["IPVersion"]?.GetValue<string>();
        Assert.Equal(expected, shown is null or "" or "nonsense" ? PluginIPVersion.Inherit : Enum.Parse<PluginIPVersion>(shown));
    }

    [Theory, MemberData(nameof(PluginIds))]
    public void AMissingPluginSettingInherits(string plugin)
        => Assert.Equal((PluginIPVersion.Inherit, true), Read(plugin, YamlConfigLoader.DeserializeString(Yaml(plugin, "x", key: "Unused", app: "PreferIPv6"))));

    [Theory, MemberData(nameof(PluginIds))]
    public void ThePluginSettingWinsOverTheAppSetting(string plugin)
    {
        bool First(string own, string app) => Read(plugin, YamlConfigLoader.DeserializeString(Yaml(plugin, own, app: app))).IPv6First;
        Assert.False(First("Inherit", "Auto"));
        Assert.False(First("Inherit", "PreferIPv4"));
        Assert.True(First("Inherit", "PreferIPv6"));
        Assert.False(First("PreferIPv4", "PreferIPv6"));
        Assert.True(First("PreferIPv6", "PreferIPv4"));
    }

    [Theory, MemberData(nameof(PluginIds))]
    public void ThePluginPageOffersEveryValueWithHelp(string plugin)
    {
        var section = Plugins.Single(p => p.Id == plugin);
        var list = ConfigSchema.Build(Sections.Sections).Single(n => n.Key == plugin).Properties!.Single(n => n.Key == section.List);
        var node = list.ValueSchema!.Properties!.Single(n => n.Key == "IPVersion");
        Assert.Equal("IP Version", node.Label);
        Assert.Equal("Inherit", node.Default?.ToString());
        Assert.Equal(Enum.GetNames<PluginIPVersion>(), node.EnumValues);
        Assert.All(node.EnumDescriptions!, d => Assert.NotEmpty(d));
    }

    // --- Changes while running ---

    [Fact]
    public void ChangingItNeedsNoRestart()
    {
        var saved = new Config();
        saved.Network.IPVersion = IPVersion.PreferIPv6;
        Assert.Empty(ConfigApply.NeedingRestart(new Config(), saved));
    }

    [Theory]
    [InlineData("Inherit", "PreferIPv6")]
    [InlineData("PreferIPv6", "Auto")]
    public async Task Eg4ReconnectsWhenItChanges(string own, string app)
    {
        List<bool> asked = [];
        var plugin = new Eg4Plugin(i => { asked.Add(i.IPv6First); return new NoInverter(); });
        SourceBinding[] bindings = [new("inverter", "realpower", new EnergyFlowSource { Type = "eg4", Settings = { ["Field"] = "pv_power" } })];
        foreach (var cfg in new[] { Yaml("eg4", "Inherit"), Yaml("eg4", own, app: app) }.Select(YamlConfigLoader.DeserializeString))
            await plugin.ProbeAsync(cfg, CancellationToken.None);
        Assert.Equal([false, true], asked);
    }

    [Theory]
    [InlineData("Inherit", "PreferIPv6")]
    [InlineData("PreferIPv6", "Auto")]
    public void TigoReconnectsWhenItChanges(string own, string app)
    {
        string Print(string yaml) => TigoConnectionRunner.Fingerprint(new TigoPlugin().Current(YamlConfigLoader.DeserializeString(yaml)).Connections[0]);
        Assert.Equal(Print(Yaml("tigo", "Inherit")), Print(Yaml("tigo", "PreferIPv4")));
        Assert.NotEqual(Print(Yaml("tigo", "Inherit")), Print(Yaml("tigo", own, app: app)));
    }

    private sealed class NoInverter : IEg4Transport
    {
        public Task<ushort[]> ReadHoldingsAsync(int start, int count, CancellationToken ct) => throw new IOException("none");
        public Task<ushort[]> ReadInputsAsync(int start, int count, CancellationToken ct) => throw new IOException("none");
        public void Dispose() { }
    }
}
