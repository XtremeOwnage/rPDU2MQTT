using rPDU2MQTT.Startup.ConfigSources;
using rPDU2MQTT.Core;
using rPDU2MQTT.Classes;
using rPDU2MQTT.Models.Config;
using rPDU2MQTT.Services.Gui;
using rPDU2MQTT.Startup;
using YamlDotNet.Serialization;
using Xunit;

namespace rPDU2MQTT.Tests;

public class IPVersionConfigTests
{
    public static TheoryData<string, IPVersion> AppValues => new()
    {
        { "Auto", IPVersion.Auto }, { "auto", IPVersion.Auto }, { "AUTO", IPVersion.Auto },
        { "PreferIPv4", IPVersion.PreferIPv4 }, { "preferipv4", IPVersion.PreferIPv4 }, { "PREFERIPV4", IPVersion.PreferIPv4 },
        { "PreferIPv6", IPVersion.PreferIPv6 }, { "preferipv6", IPVersion.PreferIPv6 }, { "PreferIpV6", IPVersion.PreferIPv6 },
    };

    [Theory, MemberData(nameof(AppValues))]
    public void AppSettingIsReadFromYaml(string text, IPVersion expected)
    {
        Assert.Equal(expected, YAMLConfigLoader.DeserializeString($"Network:\n  IPVersion: {text}\n").Network.IPVersion);
        Assert.Equal(expected, YAMLConfigLoader.DeserializeString($"network:\n  ipversion: {text}\n").Network.IPVersion);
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
    public void AMissingOrBlankAppSettingIsAuto(string yaml) => Assert.Equal(IPVersion.Auto, YAMLConfigLoader.DeserializeString(yaml).Network.IPVersion);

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
        Assert.Equal(value, YAMLConfigLoader.DeserializeString(ConfigSchema.ToYaml(cfg)).Network.IPVersion);
    }

    [Fact]
    public void TheCrdListsEveryAppValue()
    {
        object At(object node, params string[] path) => path.Aggregate(node, (n, k) => ((Dictionary<object, object>)n)[k]);
        var crd = new DeserializerBuilder().Build().Deserialize<Dictionary<object, object>>(CRDGenerator.ToYaml());
        var version = ((List<object>)At(crd, "spec", "versions"))[0];
        var field = At(version, "schema", "openAPIV3Schema", "properties", "spec", "properties", "Network", "properties", "IPVersion");
        Assert.Equal(Enum.GetNames<IPVersion>(), ((List<object>)At(field, "enum")).Cast<string>());
    }

    [Fact]
    public void ChangingItNeedsNoRestart()
    {
        var saved = new Config();
        saved.Network.IPVersion = IPVersion.PreferIPv6;
        Assert.Empty(ConfigApply.NeedingRestart(new Config(), saved));
    }
}
