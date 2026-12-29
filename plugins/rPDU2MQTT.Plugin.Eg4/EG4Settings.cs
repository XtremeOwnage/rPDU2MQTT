using System.ComponentModel;
using System.ComponentModel.DataAnnotations;
using rPDU2MQTT.Models.Config;

namespace rPDU2MQTT.Plugin.Eg4;

public sealed class EG4Settings
{
    [DefaultValue(false)]
    [Description("Read EG4 and LuxPower inverters and the GridBOSS.")]
    public bool Enabled { get; set; }

    [Description("One entry per inverter or GridBOSS.")]
    public List<EG4Inverter> Inverters { get; set; } = [];

    [DefaultValue(10)]
    [Range(5, 3600)]
    [Description("Seconds between readings of each device. Raise it if other software shares the gateway or dongle and either one times out.")]
    public int PollIntervalSeconds { get; set; } = 10;

    [DefaultValue(5)]
    [Range(1, 60)]
    [Description("Seconds before an unanswered request counts as failed. Raise it if the status shows 'no answer'.")]
    public int TimeoutSeconds { get; set; } = 5;
}

public enum EG4Model
{
    [Description("A FlexBOSS or another EG4 or LuxPower inverter.")]
    Inverter,

    [Description("The GridBOSS or MID box, which has its own registers.")]
    GridBOSS,
}

public enum EG4Framing
{
    [Display(Name = "RTU over TCP")]
    [Description("An RS485 gateway in raw or transparent mode.")]
    RTUOverTCP,

    [Description("An RS485 gateway set to convert to Modbus TCP.")]
    TCP,

    [Description("The EG4 or LuxPower Wi-Fi dongle. It accepts one connection at a time.")]
    Dongle,
}

public sealed class EG4Inverter
{
    [Description("A short ID, such as 'flexboss'. Nodes pick this device by it, so changing it disconnects them.")]
    public string Id { get; set; } = "";

    [DefaultValue(true)]
    [Description("Turn off to stop reading this device and keep its settings.")]
    public bool Enabled { get; set; } = true;

    [DefaultValue(EG4Model.Inverter)]
    [Description("Which register layout to read. The wrong one gives wrong readings.")]
    public EG4Model Model { get; set; } = EG4Model.Inverter;

    [DefaultValue(EG4Framing.RTUOverTCP)]
    [Description("What the device is connected through.")]
    public EG4Framing Framing { get; set; } = EG4Framing.RTUOverTCP;

    [Description("IP address or host name of the gateway or dongle.")]
    public string Host { get; set; } = "";

    [DefaultValue(PluginIPVersion.Inherit)]
    [Display(Name = "IP Version")]
    [Description("Which address to try first when the host name has both.")]
    public PluginIPVersion IPVersion { get; set; } = PluginIPVersion.Inherit;

    internal bool IPv6First { get; set; }

    [DefaultValue(0)]
    [Range(0, 65535)]
    [Description("0 uses 4196 for a gateway or 8000 for a dongle. Set it if your gateway listens elsewhere; Modbus TCP is usually 502.")]
    public int Port { get; set; }

    [DefaultValue(1)]
    [Range(1, 247)]
    [VisibleWhen(nameof(Framing), nameof(EG4Framing.RTUOverTCP), nameof(EG4Framing.TCP))]
    [Description("The device's Modbus address. Devices sharing one RS485 bus each need a different one.")]
    public int UnitId { get; set; } = 1;

    [VisibleWhen(nameof(Framing), nameof(EG4Framing.Dongle))]
    [Description("Printed on the dongle, such as DJ12345678. Required to connect.")]
    public string DongleSerial { get; set; } = "";

    [VisibleWhen(nameof(Framing), nameof(EG4Framing.Dongle))]
    [Description("The inverter's own serial number. Blank reads it from the first reply. If set, replies from any other serial are ignored.")]
    public string DeviceSerial { get; set; } = "";

    [DefaultValue(true)]
    [VisibleWhen(nameof(Framing), nameof(EG4Framing.Dongle))]
    [Description("On for dongles with \"E Wi-Fi ENC\" firmware. Turn off for older ones. The wrong choice fails to connect.")]
    public bool Encrypted { get; set; } = true;

    internal bool IsDongle => Framing == EG4Framing.Dongle;

    internal bool IsGridBoss => Model == EG4Model.GridBOSS;

    internal int EffectivePort => Port > 0 ? Port : IsDongle ? 8000 : 4196;
}
