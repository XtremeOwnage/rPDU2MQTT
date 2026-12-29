using rPDU2MQTT.Classes;
using rPDU2MQTT.Models.Config;
using rPDU2MQTT.Plugin.Kasa;
using Xunit;

namespace rPDU2MQTT.Tests.Plugins.Kasa;

public class KasaIPVersionTests() : PluginIPVersionTests("kasa", "Devices", typeof(KasaSettings))
{
    protected override (PluginIPVersion Own, bool IPv6First) Read(Config cfg)
    {
        var d = Assert.Single(new KasaPlugin().Current(cfg).Devices);
        return (d.IPVersion, d.IPv6First);
    }

    [Theory]
    [InlineData("Inherit", "PreferIPv6")]
    [InlineData("PreferIPv6", "Auto")]
    public async Task ReconnectsWhenItChanges(string own, string app)
    {
        List<bool> asked = [];
        var plugin = new KasaPlugin((d, _) => { asked.Add(d.IPv6First); return new KasaPluginTests.FakeStrip(); });
        await plugin.PollAsync(Cfg("Inherit"), CancellationToken.None);
        await plugin.PollAsync(Cfg(own, app), CancellationToken.None);
        Assert.Equal([false, true], asked);
    }
}
