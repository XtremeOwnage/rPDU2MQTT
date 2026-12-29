using System.Text.Json;
using rPDU2MQTT.Plugin.EmonCms;
using Xunit;

namespace rPDU2MQTT.Tests.Plugins.EmonCms;

public class EmonCMSInputListTests
{
    [Fact]
    public void GetInputs_ReplyIsParsedByNodeAndName()
    {
        using var doc = JsonDocument.Parse("""
            {"rpdu2mqtt":{"grid_realpower":{"id":"12","processList":"1:40"},"solar_energy":{"id":13,"processList":null}},
             "Solar-Assistant":{"serial_number":{"id":"2690","processList":""}}}
            """);

        var inputs = EmonCMSFeedSync.ParseInputs(doc.RootElement);

        Assert.Equal(3, inputs.Count);
        Assert.Contains(new EmonInput(12, "grid_realpower", "1:40", "rpdu2mqtt"), inputs);
        Assert.Contains(new EmonInput(13, "solar_energy", "", "rpdu2mqtt"), inputs);
        Assert.Contains(new EmonInput(2690, "serial_number", "", "Solar-Assistant"), inputs);
    }

    [Fact]
    public void GetInputs_EmptyServerIsNoInputs()
    {
        using var doc = JsonDocument.Parse("[]");
        Assert.Empty(EmonCMSFeedSync.ParseInputs(doc.RootElement));
    }
}
