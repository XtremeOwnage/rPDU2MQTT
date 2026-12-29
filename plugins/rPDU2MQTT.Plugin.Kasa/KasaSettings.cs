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

public enum KasaProtocol
{
    [Description("Tries Legacy, then KLAP.")]
    Auto,

    [Description("Older firmware, on port 9999. Needs no account.")]
    Legacy,

    [Description("Newer firmware, on port 80. Usually needs your TP-Link account.")]
    KLAP,
}

public sealed class KasaDevice
{
    [Description("A short ID, such as 'rack-strip', used to name its outlets. Blank makes one from the address, so set it if the address can change. Changing it later makes the outlets new devices.")]
    public string Id { get; set; } = "";

    [DefaultValue(true)]
    [Description("Turn off to stop reading this device and keep its settings.")]
    public bool Enabled { get; set; } = true;

    [Description("IP address or host name. Reserve the address in your router so it does not change.")]
    public string Host { get; set; } = "";

    [DefaultValue(PluginIPVersion.Inherit)]
    [Display(Name = "IP Version")]
    [Description("Which address to try first when the host name has both.")]
    public PluginIPVersion IPVersion { get; set; } = PluginIPVersion.Inherit;

    internal bool IPv6First { get; set; }

    [DefaultValue(KasaProtocol.Auto)]
    [Description("The protocol the firmware speaks. Leave on Auto unless connecting is slow or fails.")]
    public KasaProtocol Protocol { get; set; } = KasaProtocol.Auto;

    [VisibleWhen(nameof(Protocol), nameof(KasaProtocol.Auto), nameof(KasaProtocol.KLAP))]
    [Description("The email of the TP-Link account the device is registered to. Only KLAP uses it.")]
    public string? Username { get; set; }

    [VisibleWhen(nameof(Protocol), nameof(KasaProtocol.Auto), nameof(KasaProtocol.KLAP))]
    [Description("That account's password. Only KLAP uses it.")]
    public string? Password { get; set; }

    [DefaultValue(false)]
    [Description("Lets this app and Home Assistant switch the outlets. Off only reads them.")]
    public bool ActionsEnabled { get; set; }

    [Browsable(false)]
    [Description("ID of the node this device is plugged into.")]
    public string? Upstream { get; set; }

    [Browsable(false)]
    [Description("ID of the room or area this device is in.")]
    public string? Location { get; set; }

    [Browsable(false)]
    [Description("Settings kept for single outlets.")]
    public List<KasaOutletSettings> Outlets { get; set; } = [];
}

public sealed class KasaOutletSettings
{
    [Description("Outlet number, from 1.")]
    public int Outlet { get; set; } = 1;

    [Description("ID of the room or area this outlet's load is in. Blank uses the device's.")]
    public string? Location { get; set; }
}
