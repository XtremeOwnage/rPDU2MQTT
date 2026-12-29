using rPDU2MQTT.Plugin.Kasa;
using rPDU2MQTT.Core.Integrations;
using rPDU2MQTT.Services.Gui;
using rPDU2MQTT.Startup;
using Xunit;

namespace rPDU2MQTT.Tests.Plugins.Kasa;

public class KasaHelpTests
{
    [Fact]
    public void EverySettingAndOptionHasHelp() => HelpCheck.Complete(HelpCheck.Plugin("kasa", typeof(KasaSettings)));

    [Fact]
    public void EveryOutletSettingHasHelp() => HelpCheck.Complete(HelpCheck.Plugin("outlet", typeof(KasaOutletSettings))[0].Properties!);

    [Theory]
    [InlineData("Protocol", "Klap", "KLAP")]
    [InlineData("Protocol", "klap", "KLAP")]
    [InlineData("Protocol", "legacy", "Legacy")]
    public void SavedSpellingsStillRead(string key, string saved, string expected)
    {
        var cfg = YAMLConfigLoader.DeserializeString($$"""
            Plugins:
              kasa:
                Devices:
                  - {Id: one, Host: 127.0.0.1, {{key}}: {{saved}}}
            """);
        var item = new KasaPlugin().Current(cfg).Devices[0];
        Assert.Equal(expected, item.GetType().GetProperty(key)!.GetValue(item)!.ToString());
        var sections = new PluginSchemaSections([("kasa", "kasa", typeof(KasaSettings), null)], []);
        Assert.Contains($"\"{key}\":\"{expected}\"", ConfigSchema.ToJson(cfg, sections));
    }
}
