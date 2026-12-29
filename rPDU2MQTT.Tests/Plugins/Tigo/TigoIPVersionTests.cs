using rPDU2MQTT.Classes;
using rPDU2MQTT.Models.Config;
using rPDU2MQTT.Plugin.Tigo;
using Xunit;

namespace rPDU2MQTT.Tests.Plugins.Tigo;

public class TigoIPVersionTests() : PluginIPVersionTests("tigo", "Connections", typeof(TigoSettings))
{
    protected override (PluginIPVersion Own, bool IPv6First) Read(Config cfg)
    {
        var c = Assert.Single(new TigoPlugin().Current(cfg).Connections);
        return (c.IPVersion, c.IPv6First);
    }

    [Theory]
    [InlineData("Inherit", "PreferIPv6")]
    [InlineData("PreferIPv6", "Auto")]
    public void ReconnectsWhenItChanges(string own, string app)
    {
        string Print(Config cfg) => TigoConnectionRunner.Fingerprint(new TigoPlugin().Current(cfg).Connections[0]);
        Assert.Equal(Print(Cfg("Inherit")), Print(Cfg("PreferIPv4")));
        Assert.NotEqual(Print(Cfg("Inherit")), Print(Cfg(own, app)));
    }
}
