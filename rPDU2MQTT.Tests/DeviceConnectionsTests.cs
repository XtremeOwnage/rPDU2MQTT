using System.Text.Json;
using rPDU2MQTT.Models.HomeAssistant;
using rPDU2MQTT.Models.PDU;
using rPDU2MQTT.Services;
using Xunit;

namespace rPDU2MQTT.Tests;

public class DeviceConnectionsTests
{
    [Fact]
    public void RPdu_Deserializes_Network_MacAndIp()
    {
        const string json = """
        {
          "sys": { "serialNumber": "ABC", "oem": "GEI" },
          "conf": {
            "network": {
              "ethernet": {
                "macAddr": "00:19:85:0c:26:ae",
                "address": { "1": { "mutable": true, "prefix": 24, "address": "10.100.0.11" } }
              }
            }
          }
        }
        """;

        var pdu = JsonSerializer.Deserialize<rPDU>(json);

        Assert.NotNull(pdu);
        Assert.Equal("00:19:85:0c:26:ae", pdu!.Conf?.Network?.Ethernet?.MacAddr);
        Assert.Equal("10.100.0.11", pdu.Conf?.Network?.Ethernet?.Address?.The1?.Address);
    }

    [Theory]
    [InlineData("C0:06:C3:00:00:01")]
    [InlineData("C006C3000001")]
    [InlineData("c0-06-c3-00-00-01")]
    public void Device_Connections_CarryMacAndIp(string mac)
    {
        var device = new Device { MacAddress = mac, IpAddress = "10.0.0.5" };
        Assert.Equal([["mac", "c0:06:c3:00:00:01"], ["ip", "10.0.0.5"]], device.Connections());
    }

    [Fact]
    public void Device_WithoutAddresses_HasNoConnections()
        => Assert.Null(new Device { MacAddress = "", IpAddress = "strip.lan" }.Connections());

    [Fact]
    public void Discovery_KeepsTheParentsDetails_WhenTheDeviceHasNone()
    {
        var discovery = new DiscoveryDevice { SoftwareVersion = "5.1", Connections = [["ip", "10.0.0.7"]] };
        HomeAssistantDiscoveryService.ApplyDeviceDetails(discovery, new Device());
        Assert.Equal("5.1", discovery.SoftwareVersion);
        Assert.Equal([["ip", "10.0.0.7"]], discovery.Connections);

        HomeAssistantDiscoveryService.ApplyDeviceDetails(discovery, new Device { MacAddress = "C006C3000001", Firmware = "1.0.12" });
        Assert.Equal("1.0.12", discovery.SoftwareVersion);
        Assert.Equal([["mac", "c0:06:c3:00:00:01"]], discovery.Connections);
    }
}
