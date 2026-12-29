using rPDU2MQTT.Classes;
using rPDU2MQTT.Models.Config;
using rPDU2MQTT.Plugin.Eg4;
using Xunit;

namespace rPDU2MQTT.Tests.Plugins.Eg4;

public class Eg4IPVersionTests() : PluginIPVersionTests("eg4", "Inverters", typeof(Eg4Settings))
{
    protected override (PluginIPVersion Own, bool IPv6First) Read(Config cfg)
    {
        var i = Assert.Single(new Eg4Plugin().Current(cfg).Inverters);
        return (i.IPVersion, i.IPv6First);
    }

    [Theory]
    [InlineData("Inherit", "PreferIPv6")]
    [InlineData("PreferIPv6", "Auto")]
    public async Task ReconnectsWhenItChanges(string own, string app)
    {
        List<bool> asked = [];
        var plugin = new Eg4Plugin(i => { asked.Add(i.IPv6First); return new NoInverter(); });
        await plugin.ProbeAsync(Cfg("Inherit"), CancellationToken.None);
        await plugin.ProbeAsync(Cfg(own, app), CancellationToken.None);
        Assert.Equal([false, true], asked);
    }

    private sealed class NoInverter : IEg4Transport
    {
        public Task<ushort[]> ReadHoldingsAsync(int start, int count, CancellationToken ct) => throw new IOException("none");
        public Task<ushort[]> ReadInputsAsync(int start, int count, CancellationToken ct) => throw new IOException("none");
        public void Dispose() { }
    }
}
