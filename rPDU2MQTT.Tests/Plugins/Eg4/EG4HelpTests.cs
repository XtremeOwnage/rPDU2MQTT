using rPDU2MQTT.Plugin.Eg4;
using rPDU2MQTT.Core.Integrations;
using rPDU2MQTT.Services.Gui;
using rPDU2MQTT.Startup;
using Xunit;

namespace rPDU2MQTT.Tests.Plugins.Eg4;

public class EG4HelpTests
{
    [Fact]
    public void EverySettingAndOptionHasHelp() => HelpCheck.Complete(HelpCheck.Plugin("eg4", typeof(EG4Settings)));

    [Theory]
    [InlineData("Framing", "RtuOverTcp", "RTUOverTCP")]
    [InlineData("Framing", "rtuovertcp", "RTUOverTCP")]
    [InlineData("Framing", "Tcp", "TCP")]
    [InlineData("Framing", "dongle", "Dongle")]
    [InlineData("Model", "GridBoss", "GridBOSS")]
    public void SavedSpellingsStillRead(string key, string saved, string expected)
    {
        var cfg = YAMLConfigLoader.DeserializeString($$"""
            Plugins:
              eg4:
                Inverters:
                  - {Id: one, Host: 127.0.0.1, {{key}}: {{saved}}}
            """);
        var item = new EG4Plugin().Current(cfg).Inverters[0];
        Assert.Equal(expected, item.GetType().GetProperty(key)!.GetValue(item)!.ToString());
        var sections = new PluginSchemaSections([("eg4", "eg4", typeof(EG4Settings), null)], []);
        Assert.Contains($"\"{key}\":\"{expected}\"", ConfigSchema.ToJson(cfg, sections));
    }
}
