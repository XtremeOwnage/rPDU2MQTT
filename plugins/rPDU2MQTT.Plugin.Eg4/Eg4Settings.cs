using System.ComponentModel;
using System.ComponentModel.DataAnnotations;
using rPDU2MQTT.Models.Config;

namespace rPDU2MQTT.Plugin.Eg4;

public sealed class Eg4Settings
{
    [DefaultValue(false)]
    [Description("Read EG4 and LuxPower inverters and the GridBOSS.")]
    public bool Enabled { get; set; }

    [Description("The inverters and GridBOSS units to read.")]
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
    [Description("Stable id for this device, e.g. 'flexboss'. Bindings name it in Settings.Device.")]
    public string Id { get; set; } = "";

    [DefaultValue(true)]
    [Description("Read this device.")]
    public bool Enabled { get; set; } = true;

    [DefaultValue("Inverter")]
    [Required]
    [AllowedValues("Inverter", "GridBoss")]
    [Description("Inverter: an EG4 or LuxPower inverter. GridBoss: an EG4 GridBOSS.")]
    public string Model { get; set; } = "Inverter";

    [DefaultValue("RtuOverTcp")]
    [Required]
    [AllowedValues("RtuOverTcp", "Tcp", "Dongle")]
    [Description("RtuOverTcp: an RS485 gateway passing RTU frames through. Tcp: an RS485 gateway converting to Modbus TCP. Dongle: the EG4/LuxPower WiFi dongle.")]
    public string Framing { get; set; } = "RtuOverTcp";

    [Description("IP address or host name of the gateway or dongle.")]
    public string Host { get; set; } = "";

    [DefaultValue(0)]
    [Range(0, 65535)]
    [Description("TCP port; 0 uses 4196 for a gateway, 8000 for a dongle.")]
    public int Port { get; set; }

    [DefaultValue(1)]
    [Range(1, 247)]
    [VisibleWhen(nameof(Framing), "RtuOverTcp", "Tcp")]
    [Description("Modbus unit id.")]
    public int UnitId { get; set; } = 1;

    [VisibleWhen(nameof(Framing), "Dongle")]
    [Description("Dongle serial number, e.g. DJ54172188.")]
    public string DongleSerial { get; set; } = "";

    [VisibleWhen(nameof(Framing), "Dongle")]
    [Description("Serial number of the device behind the dongle; blank takes it from the first reply.")]
    public string DeviceSerial { get; set; } = "";

    [DefaultValue(true)]
    [VisibleWhen(nameof(Framing), "Dongle")]
    [Description("The dongle encrypts its port (\"E Wi-Fi ENC\" firmware); off for older dongles.")]
    public bool Encrypted { get; set; } = true;

    internal bool IsDongle => string.Equals(Framing, "Dongle", StringComparison.OrdinalIgnoreCase);

    internal bool IsGridBoss => string.Equals(Model, "GridBoss", StringComparison.OrdinalIgnoreCase);

    internal int EffectivePort => Port > 0 ? Port : IsDongle ? 8000 : 4196;
}
