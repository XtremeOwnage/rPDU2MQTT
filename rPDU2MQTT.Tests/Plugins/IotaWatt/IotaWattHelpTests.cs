using rPDU2MQTT.Plugin.IotaWatt;
using Xunit;

namespace rPDU2MQTT.Tests.Plugins.IotaWatt;

public class IotaWattHelpTests
{
    [Fact]
    public void EverySettingAndOptionHasHelp() => HelpCheck.Complete(HelpCheck.Plugin("iotawatt", typeof(IotaWattSettings)));
}
