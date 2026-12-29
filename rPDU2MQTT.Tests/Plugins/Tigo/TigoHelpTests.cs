using rPDU2MQTT.Plugin.Tigo;
using rPDU2MQTT.Core.Integrations;
using rPDU2MQTT.Services.Gui;
using rPDU2MQTT.Startup;
using Xunit;

namespace rPDU2MQTT.Tests.Plugins.Tigo;

public class TigoHelpTests
{
    [Fact]
    public void EverySettingAndOptionHasHelp() => HelpCheck.Complete(HelpCheck.Plugin("tigo", typeof(TigoSettings)));

    [Theory]
    [InlineData("Mode", "poll", "Poll")]
    [InlineData("Mode", "Poll", "Poll")]
    public void SavedSpellingsStillRead(string key, string saved, string expected)
    {
        var cfg = YAMLConfigLoader.DeserializeString($$"""
            Plugins:
              tigo:
                Connections:
                  - {Id: one, Host: 127.0.0.1, {{key}}: {{saved}}}
            """);
        var item = new TigoPlugin().Current(cfg).Connections[0];
        Assert.Equal(expected, item.GetType().GetProperty(key)!.GetValue(item)!.ToString());
        var sections = new PluginSchemaSections([("tigo", "tigo", typeof(TigoSettings), null)], []);
        Assert.Contains($"\"{key}\":\"{expected}\"", ConfigSchema.ToJson(cfg, sections));
    }
}
