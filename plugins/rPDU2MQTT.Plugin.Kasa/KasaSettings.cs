using System.ComponentModel;
using System.ComponentModel.DataAnnotations;

namespace rPDU2MQTT.Plugin.Kasa;

public sealed class KasaSettings
{
    [DefaultValue(false)]
    [Description("Read TP-Link Kasa plugs and power strips.")]
    public bool Enabled { get; set; }

    [Description("The plugs and strips to read.")]
    public List<KasaDevice> Devices { get; set; } = [];

    [DefaultValue(10)]
    [Description("Seconds between polls.")]
    public int PollIntervalSeconds { get; set; } = 10;

    [DefaultValue(5)]
    [Description("Seconds to wait for a device to answer.")]
    public int TimeoutSeconds { get; set; } = 5;
}

public sealed class KasaDevice
{
    [Description("Stable id for this device, e.g. 'rack-strip'.")]
    public string Id { get; set; } = "";

    [Description("Friendly name. Blank uses the device's own name.")]
    public string? Name { get; set; }

    [DefaultValue(true)]
    [Description("Read this device.")]
    public bool Enabled { get; set; } = true;

    [Description("IP address or host name.")]
    public string Host { get; set; } = "";

    [DefaultValue("Auto")]
    [Required]
    [AllowedValues("Auto", "Legacy", "Klap")]
    [Description("Auto: legacy port 9999, then KLAP on port 80. KLAP needs the TP-Link account on newer firmware.")]
    public string Protocol { get; set; } = "Auto";

    [Description("TP-Link account email, for KLAP.")]
    public string? Username { get; set; }

    [Description("TP-Link account password, for KLAP.")]
    public string? Password { get; set; }
}
