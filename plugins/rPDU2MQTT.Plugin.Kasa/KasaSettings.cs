using System.ComponentModel;
using System.ComponentModel.DataAnnotations;
using rPDU2MQTT.Models.Config;

namespace rPDU2MQTT.Plugin.Kasa;

public sealed class KasaSettings
{
    [DefaultValue(false)]
    [Description("Read TP-Link Kasa plugs and power strips.")]
    public bool Enabled { get; set; }

    [Description("One entry per plug or strip.")]
    public List<KasaDevice> Devices { get; set; } = [];

    [DefaultValue(10)]
    [Range(2, 3600)]
    [Description("Seconds between readings of each device. Lower follows changes sooner, with more traffic to the plugs.")]
    public int PollIntervalSeconds { get; set; } = 10;

    [Browsable(false)]
    public List<string> DeviceTags { get; set; } = [];

    [Browsable(false)]
    public List<string> OutletTags { get; set; } = [];

    [DefaultValue(5)]
    [Range(1, 60)]
    [Description("Seconds before an unanswered request counts as failed. Raise it for plugs on weak Wi-Fi.")]
    public int TimeoutSeconds { get; set; } = 5;
}

public sealed class KasaDevice
{
    [Description("A short id, such as 'rack-strip', used to name its outlets. Blank makes one from the address, so set it if the address can change. Changing it later makes the outlets new devices.")]
    public string Id { get; set; } = "";

    [DefaultValue(true)]
    [Description("Turn off to stop reading this device and keep its settings.")]
    public bool Enabled { get; set; } = true;

    [Description("IP address or host name. Reserve the address in your router so it does not change.")]
    public string Host { get; set; } = "";

    [DefaultValue("Auto")]
    [Required]
    [AllowedValues("Auto", "PreferIPv4", "PreferIPv6")]
    [Description("Which address to try first when the host is a name. The other is used if the first does not answer. Auto tries IPv4 first.")]
    public string IpVersion { get; set; } = "Auto";

    [DefaultValue("Auto")]
    [Required]
    [AllowedValues("Auto", "Legacy", "Klap")]
    [Description("Auto tries the older protocol (port 9999), then KLAP (port 80). Pick one to skip the other. KLAP is on newer firmware and usually needs your TP-Link account.")]
    public string Protocol { get; set; } = "Auto";

    [VisibleWhen(nameof(Protocol), "Auto", "Klap")]
    [Description("The email of the TP-Link account the device is registered to. Only KLAP uses it.")]
    public string? Username { get; set; }

    [VisibleWhen(nameof(Protocol), "Auto", "Klap")]
    [Description("That account's password. Only KLAP uses it.")]
    public string? Password { get; set; }

    [DefaultValue(false)]
    [Description("Lets this app and Home Assistant switch the outlets. Off only reads them.")]
    public bool ActionsEnabled { get; set; }

    [Browsable(false)]
    public string? Upstream { get; set; }

    [Browsable(false)]
    public string? Location { get; set; }

    [Browsable(false)]
    public List<KasaOutletSettings> Outlets { get; set; } = [];
}

public sealed class KasaOutletSettings
{
    /// <summary>Outlet number, from 1.</summary>
    public int Outlet { get; set; } = 1;

    public string? Location { get; set; }
}
