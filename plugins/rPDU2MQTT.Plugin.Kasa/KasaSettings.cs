using System.ComponentModel;
using System.ComponentModel.DataAnnotations;
using rPDU2MQTT.Models.Config;

namespace rPDU2MQTT.Plugin.Kasa;

public sealed class KasaSettings
{
    [DefaultValue(false)]
    [Description("Read TP-Link Kasa plugs and power strips.")]
    public bool Enabled { get; set; }

    [Description("The plugs and strips to read.")]
    public List<KasaDevice> Devices { get; set; } = [];

    [DefaultValue(10)]
    [Range(2, 3600)]
    [Description("Seconds between polls.")]
    public int PollIntervalSeconds { get; set; } = 10;

    [TagChoices]
    [Description("Tags for every Kasa device.")]
    public List<string> DeviceTags { get; set; } = [];

    [TagChoices]
    [Description("Tags for every Kasa outlet.")]
    public List<string> OutletTags { get; set; } = [];

    [DefaultValue(5)]
    [Range(1, 60)]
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

    [VisibleWhen(nameof(Protocol), "Auto", "Klap")]
    [Description("TP-Link account email, for KLAP.")]
    public string? Username { get; set; }

    [VisibleWhen(nameof(Protocol), "Auto", "Klap")]
    [Description("TP-Link account password, for KLAP.")]
    public string? Password { get; set; }

    [DefaultValue(false)]
    [Description("Allow switching outlets on and off. Off is monitor only.")]
    public bool ActionsEnabled { get; set; }

    [ChoicesFrom("/api/flow/node-choices")]
    [Description("The node that feeds this device.")]
    public string? Upstream { get; set; }

    [ChoicesFrom("/api/integrations/locations/places")]
    [Description("The room, area, floor or site this device is in.")]
    public string? Location { get; set; }

    [Description("Settings for single outlets.")]
    public List<KasaOutletSettings> Outlets { get; set; } = [];
}

public sealed class KasaOutletSettings
{
    [Range(1, 64)]
    [Description("Outlet number, from 1.")]
    public int Outlet { get; set; } = 1;

    [ChoicesFrom("/api/integrations/locations/places")]
    [Description("The room, area, floor or site this outlet is in. Blank uses the device's.")]
    public string? Location { get; set; }
}
