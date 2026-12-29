using System.Text.Json.Nodes;
using rPDU2MQTT.Classes;
using rPDU2MQTT.Core.Integrations;
using rPDU2MQTT.Models.Config;
using rPDU2MQTT.Services.Gui;
using rPDU2MQTT.Startup;
using Xunit;

namespace rPDU2MQTT.Tests.Plugins;

/// <summary>The IP Version checks every plugin with the setting must pass.</summary>
public abstract class PluginIPVersionTests(string id, string list, Type settings)
{
    /// <summary>The one device's setting, and whether it tries IPv6 first.</summary>
    protected abstract (PluginIPVersion Own, bool IPv6First) Read(Config cfg);

    public static TheoryData<string, PluginIPVersion> Values => new()
    {
        { "Inherit", PluginIPVersion.Inherit }, { "inherit", PluginIPVersion.Inherit },
        { "PreferIPv4", PluginIPVersion.PreferIPv4 }, { "preferipv4", PluginIPVersion.PreferIPv4 },
        { "PreferIPv6", PluginIPVersion.PreferIPv6 }, { "PREFERIPV6", PluginIPVersion.PreferIPv6 },
        { "", PluginIPVersion.Inherit }, { "nonsense", PluginIPVersion.Inherit },
    };

    protected Config Cfg(string own, string app = "Auto", string key = "IPVersion") => YamlConfigLoader.DeserializeString($$"""
        Network: {IPVersion: {{app}}}
        Plugins:
          {{id}}:
            Enabled: true
            {{list}}:
              - {Id: one, Host: 127.0.0.1, {{key}}: {{own}}}
        """);

    [Theory, MemberData(nameof(Values))]
    public void IsReadFromYaml(string text, PluginIPVersion expected)
    {
        Assert.Equal(expected, Read(Cfg(text)).Own);
        Assert.Equal(expected, Read(Cfg(text, key: "ipversion")).Own);
    }

    [Theory, MemberData(nameof(Values))]
    public void IsReadFromACustomResource(string text, PluginIPVersion expected)
        => Assert.Equal(expected, Read(ConfigSchema.FromJson(ConfigSchema.ToJson(Cfg(text)))).Own);

    [Theory, MemberData(nameof(Values))]
    public void TheGuiIsGivenAKnownValue(string text, PluginIPVersion expected)
    {
        var json = ConfigSchema.ToJson(Cfg(text), new PluginSchemaSections([(id, id, settings, null)], []));
        var shown = JsonNode.Parse(json)!["Plugins"]![id]![list]![0]!["IPVersion"]?.GetValue<string>();
        Assert.Equal(expected, shown is null or "" or "nonsense" ? PluginIPVersion.Inherit : Enum.Parse<PluginIPVersion>(shown));
    }

    [Fact]
    public void AMissingValueInherits() => Assert.Equal((PluginIPVersion.Inherit, true), Read(Cfg("x", app: "PreferIPv6", key: "Unused")));

    [Theory]
    [InlineData("Inherit", "Auto", false)]
    [InlineData("Inherit", "PreferIPv4", false)]
    [InlineData("Inherit", "PreferIPv6", true)]
    [InlineData("PreferIPv4", "PreferIPv6", false)]
    [InlineData("PreferIPv6", "PreferIPv4", true)]
    public void WinsOverTheAppSetting(string own, string app, bool ipv6First) => Assert.Equal(ipv6First, Read(Cfg(own, app)).IPv6First);

    [Fact]
    public void ThePageOffersEveryValueWithHelp()
    {
        var section = ConfigSchema.Build([(id, id, settings, null)]).Single(n => n.Key == id);
        var node = section.Properties!.Single(n => n.Key == list).ValueSchema!.Properties!.Single(n => n.Key == "IPVersion");
        Assert.Equal("IP Version", node.Label);
        Assert.Equal("Inherit", node.Default?.ToString());
        Assert.Equal(Enum.GetNames<PluginIPVersion>(), node.EnumValues);
        Assert.All(node.EnumDescriptions!, d => Assert.NotEmpty(d));
    }
}
