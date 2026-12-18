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

    /// <summary>False when the plugin that reported it is set to monitor only.</summary>
    [JsonIgnore]
    public bool Controllable { get; set; } = true;
}
