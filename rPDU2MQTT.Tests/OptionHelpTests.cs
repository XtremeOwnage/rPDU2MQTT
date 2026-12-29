using System.ComponentModel.DataAnnotations;
using rPDU2MQTT.Models.Config;
using rPDU2MQTT.Services.Gui;
using Xunit;

namespace rPDU2MQTT.Tests;

public class OptionHelpTests
{
    [Fact]
    public void EverySettingAndOptionHasHelp() => HelpCheck.Complete(ConfigSchema.Build());

    [Theory]
    [InlineData("Modbus.Connections[].Framing", "auto", "tcp", "rtu-over-tcp")]
    [InlineData("EnergyFlow.Nodes[].Kind", "node", "panel", "breaker", "inverter", "battery", "solar", "grid", "load")]
    [InlineData("EnergyFlow.Nodes[].Sources[].Accumulation", "lifetime", "period")]
    [InlineData("EnergyFlow.Nodes[].Sources[].DataType", "uint16", "int16", "uint32", "int32", "float32")]
    [InlineData("EnergyFlow.Panels[].Breakers[].State", "identified", "unknown", "unused")]
    [InlineData("History.Provider", "local", "prometheus", "emoncms", "homeassistant")]
    [InlineData("MQTT.Connection.Scheme", "mqtt", "mqtts", "ws", "wss")]
    [InlineData("Pdus[].Connection.Scheme", "http", "https")]
    [InlineData("EmonCMS.Transport", "Http", "Mqtt")]
    public void SavedValuesAreUnchanged(string path, params string[] values)
        => Assert.Equal(values, HelpCheck.Saved(ConfigSchema.Build(), path));

    [Fact]
    public void NodeModesAndPrometheusLabelsAreUnchanged()
    {
        Assert.Equal(["auto", "none", "residual", "static", "untracked"], HelpCheck.Saved(ConfigSchema.Build(), "EnergyFlow.Nodes[].Mode").Order());
        Assert.Equal(Integrations.Prometheus.PrometheusLabels.Supported, HelpCheck.Saved(ConfigSchema.Build(), "Prometheus.Labels[]"));
    }

    [Fact]
    public void AStringChoiceIsStillValidated()
    {
        bool Valid(string framing) => Validator.TryValidateProperty(framing, new ValidationContext(new ModbusConnection()) { MemberName = nameof(ModbusConnection.Framing) }, null);
        Assert.True(Valid("rtu-over-tcp"));
        Assert.False(Valid("RTUOverTCP"));
    }

    [Theory]
    [InlineData("McpEnabled", "MCP Enabled")]
    [InlineData("Gfci", "GFCI")]
    [InlineData("EmonCmsTag", "EmonCMS Tag")]
    [InlineData("OneviewGroups", "OneView Groups")]
    [InlineData("TimeoutMs", "Timeout (ms)")]
    [InlineData("IpAddress", "IP Address")]
    [InlineData("MsgCount", "Msg Count")]
    public void LabelsSpellAcronymsInCapitals(string key, string label) => Assert.Equal(label, ConfigSchema.Spaced(key));

    [Theory]
    [InlineData("The Pdu to read", true)]
    [InlineData("Needs an id", true)]
    [InlineData("An Ip address", true)]
    [InlineData("The PDU's IP address and ID", false)]
    [InlineData("Set Prometheus.Url or ApiKey", false)]
    [InlineData("Placeholders: {id}, 'outlet:id'", false)]
    public void MiscasedAcronymsAreFound(string text, bool found) => Assert.Equal(found, HelpCheck.Miscased(text));
}
