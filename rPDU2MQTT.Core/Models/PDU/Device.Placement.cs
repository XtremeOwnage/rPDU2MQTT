using System.Text.Json.Serialization;

namespace rPDU2MQTT.Models.PDU;

public partial class Device
{
    /// <summary>Flow node id that feeds this device, set by the plugin that reported it.</summary>
    [JsonIgnore]
    public string? Upstream { get; set; }

    /// <summary>Location id this device is in, set by the plugin that reported it.</summary>
    [JsonIgnore]
    public string? Location { get; set; }

    /// <summary>Tags the reporting plugin gives this device.</summary>
    [JsonIgnore]
    public IReadOnlyList<string> Tags { get; set; } = [];

    /// <summary>Tags the reporting plugin gives each of this device's outlets.</summary>
    [JsonIgnore]
    public IReadOnlyList<string> OutletTags { get; set; } = [];

    /// <summary>False when the plugin that reported it is set to monitor only.</summary>
    [JsonIgnore]
    public bool Controllable { get; set; } = true;
}

public partial class Outlet
{
    /// <summary>Location id this outlet is in when it differs from its device's.</summary>
    [JsonIgnore]
    public string? Location { get; set; }
}
