using System.ComponentModel;
using System.ComponentModel.DataAnnotations;
using rPDU2MQTT.Models.Config;

namespace rPDU2MQTT.Plugin.Eg4;

public sealed class Eg4Settings
{
    [DefaultValue(false)]
    [Description("Read EG4 and LuxPower inverters and the GridBOSS.")]
    public bool Enabled { get; set; }

    [Description("One entry per inverter or GridBOSS.")]
    public List<Eg4Inverter> Inverters { get; set; } = [];

    [DefaultValue(10)]
    [Range(5, 3600)]
    [Description("Seconds between readings of each device. Raise it if other software shares the gateway or dongle and either one times out.")]
    public int PollIntervalSeconds { get; set; } = 10;

    [DefaultValue(5)]
    [Range(1, 60)]
    [Description("Seconds before an unanswered request counts as failed. Raise it if the status shows 'no answer'.")]
    public int TimeoutSeconds { get; set; } = 5;
}

public sealed class Eg4Inverter
{
    [Description("A short id, such as 'flexboss'. Nodes pick this device by it, so changing it disconnects them.")]
    public string Id { get; set; } = "";

    [DefaultValue(true)]
    [Description("Turn off to stop reading this device and keep its settings.")]
    public bool Enabled { get; set; } = true;

    [DefaultValue("Inverter")]
    [Required]
    [AllowedValues("Inverter", "GridBoss")]
    [Description("Which register layout to read. The wrong one gives wrong readings.")]
    public string Model { get; set; } = "Inverter";

    [DefaultValue("RtuOverTcp")]
    [Required]
    [AllowedValues("RtuOverTcp", "Tcp", "Dongle")]
    [Description("RtuOverTcp: an RS485 gateway in raw or transparent mode. Tcp: an RS485 gateway set to convert to Modbus TCP. Dongle: the EG4 or LuxPower Wi-Fi dongle.")]
    public string Framing { get; set; } = "RtuOverTcp";

    [Description("IP address or host name of the gateway or dongle.")]
    public string Host { get; set; } = "";

    [DefaultValue("Auto")]
    [Required]
    [AllowedValues("Auto", "PreferIPv4", "PreferIPv6")]
    [Description("Which address to try first when the host is a name. The other is used if the first does not answer. Auto tries IPv4 first.")]
    public string IpVersion { get; set; } = "Auto";

    [DefaultValue(0)]
    [Range(0, 65535)]
    [Description("0 uses 4196 for a gateway or 8000 for a dongle. Set it if your gateway listens elsewhere; Modbus TCP is usually 502.")]
    public int Port { get; set; }

    [DefaultValue(1)]
    [Range(1, 247)]
    [VisibleWhen(nameof(Framing), "RtuOverTcp", "Tcp")]
    [Description("The device's Modbus address. Devices sharing one RS485 bus each need a different one.")]
    public int UnitId { get; set; } = 1;

    [VisibleWhen(nameof(Framing), "Dongle")]
    [Description("Printed on the dongle, such as DJ12345678. Required to connect.")]
    public string DongleSerial { get; set; } = "";

    [VisibleWhen(nameof(Framing), "Dongle")]
    [Description("The inverter's own serial number. Blank reads it from the first reply. If set, replies from any other serial are ignored.")]
    public string DeviceSerial { get; set; } = "";

    [DefaultValue(true)]
    [VisibleWhen(nameof(Framing), "Dongle")]
    [Description("On for dongles with \"E Wi-Fi ENC\" firmware. Turn off for older ones. The wrong choice fails to connect.")]
    public bool Encrypted { get; set; } = true;

    internal bool IsDongle => string.Equals(Framing, "Dongle", StringComparison.OrdinalIgnoreCase);

    internal bool IsGridBoss => string.Equals(Model, "GridBoss", StringComparison.OrdinalIgnoreCase);

    internal int EffectivePort => Port > 0 ? Port : IsDongle ? 8000 : 4196;
}
