using rPDU2MQTT.Classes;
using rPDU2MQTT.Models.Config;
using rPDU2MQTT.Plugin.Eg4;
using Xunit;

namespace rPDU2MQTT.Tests.Plugins.Eg4;

public class EG4IPVersionTests() : PluginIPVersionTests("eg4", "Inverters", typeof(EG4Settings))
{
    protected override (PluginIPVersion Own, bool IPv6First) Read(Config cfg)
    {
        var i = Assert.Single(new EG4Plugin().Current(cfg).Inverters);
        return (i.IPVersion, i.IPv6First);
    }

    [Theory]
    [InlineData("Inherit", "PreferIPv6")]
    [InlineData("PreferIPv6", "Auto")]
    public async Task ReconnectsWhenItChanges(string own, string app)
    {
        List<bool> asked = [];
        var plugin = new EG4Plugin(i => { asked.Add(i.IPv6First); return new NoInverter(); });
        await plugin.ProbeAsync(Cfg("Inherit"), CancellationToken.None);
        await plugin.ProbeAsync(Cfg(own, app), CancellationToken.None);
        Assert.Equal([false, true], asked);
    }

    private sealed class NoInverter : IEG4Transport
    {
        public Task<ushort[]> ReadHoldingsAsync(int start, int count, CancellationToken ct) => throw new IOException("none");
        public Task<ushort[]> ReadInputsAsync(int start, int count, CancellationToken ct) => throw new IOException("none");
        public void Dispose() { }
    }
}
