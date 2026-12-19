using System.ComponentModel;
using System.ComponentModel.DataAnnotations;

namespace rPDU2MQTT.Plugin.Eg4;

public sealed class Eg4Settings
{
    [DefaultValue(false)]
    [Description("Read EG4 and LuxPower inverters over Modbus.")]
    public bool Enabled { get; set; }

    [Description("The inverters to read.")]
    public List<Eg4Inverter> Inverters { get; set; } = [];

    [DefaultValue(10)]
    [Range(5, 3600)]
    [Description("Seconds between polls.")]
    public int PollIntervalSeconds { get; set; } = 10;

    [DefaultValue(5)]
    [Range(1, 60)]
    [Description("Seconds to wait for an answer.")]
    public int TimeoutSeconds { get; set; } = 5;
}

public sealed class Eg4Inverter
{
    [Description("Stable id for this inverter, e.g. 'flexboss'. Bindings name it in Settings.Device.")]
    public string Id { get; set; } = "";

    [DefaultValue(true)]
    [Description("Read this inverter.")]
    public bool Enabled { get; set; } = true;

    [Description("IP address or host name of the RS485-to-Ethernet gateway.")]
    public string Host { get; set; } = "";

    [DefaultValue(4196)]
    [Range(1, 65535)]
    [Description("Gateway TCP port.")]
    public int Port { get; set; } = 4196;

    [DefaultValue("RtuOverTcp")]
    [Required]
    [AllowedValues("RtuOverTcp", "Tcp")]
    [Description("RtuOverTcp: the gateway passes RTU frames through. Tcp: the gateway converts to Modbus TCP.")]
    public string Framing { get; set; } = "RtuOverTcp";

    [DefaultValue(1)]
    [Range(1, 247)]
    [Description("Modbus unit id of the inverter.")]
    public int UnitId { get; set; } = 1;
}
