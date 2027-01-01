using rPDU2MQTT.Plugin.Kiosk;
using Xunit;

namespace rPDU2MQTT.Tests.Plugins.Kiosk;

public class KioskHelpTests
{
    [Fact]
    public void EverySettingAndOptionHasHelp() => HelpCheck.Complete(HelpCheck.Plugin("kiosk", typeof(KioskSettings)));

    [Theory]
    [InlineData("Type", "overview", "sankey", "sunburst", "treemap", "map", "solar", "floor-plan")]
    [InlineData("Theme", "dark", "light")]
    [InlineData("Metric", "realpower", "energy_d", "cost_d", "apparentpower", "current")]
    [InlineData("Routing", "curved", "ortho", "ortho-round")]
    [InlineData("Direction", "auto", "down", "across")]
    [InlineData("Reading", "power", "vin", "iin", "temp", "dev", "rated")]
    [InlineData("Period", "now", "today", "week", "circuits")]
    [InlineData("HideItems[]", "outlets", "lights", "appliances", "power", "network")]
    public void OptionsMatchTheKioskPage(string key, params string[] values)
        => Assert.Equal(values, HelpCheck.Saved(HelpCheck.Plugin("kiosk", typeof(KioskSettings)), "kiosk.Views[]." + key));
}
